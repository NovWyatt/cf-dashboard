// Gọi API Cloudflare lấy danh sách tài nguyên và số liệu sử dụng 31 ngày gần nhất.
// Chỉ đọc. Tự giới hạn số subrequest dưới ngưỡng 50 của gói Workers Free.

const API = 'https://api.cloudflare.com/client/v4';
const FREE_SUBREQUEST_BUDGET = 46; // chừa khoảng an toàn dưới giới hạn 50 external subrequests của gói Free
const MAX_SCHEDULE_LOOKUPS = 25;

export const isoDate = (d) => d.toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(d.getTime() + n * 86_400_000);

function client(token, counter) {
  const call = async (path, init = {}) => {
    counter.used += 1;
    try {
      const res = await fetch(`${API}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body || body.success === false) {
        const msg = body?.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
        return { ok: false, status: res.status, error: msg };
      }
      return { ok: true, result: body.result, info: body.result_info };
    } catch (e) {
      return { ok: false, status: 0, error: String(e?.message || e) };
    }
  };
  return call;
}

const GQL = `query Usage($a: string!, $s: Date!, $e: Date!, $ms: Date!) {
  viewer { accounts(filter: { accountTag: $a }) {
    w: workersInvocationsAdaptive(limit: 5000, filter: { date_geq: $s, date_leq: $e }) {
      dimensions { date scriptName } sum { requests errors subrequests cpuTimeUs } quantiles { cpuTimeP50 cpuTimeP99 } }
    pf: pagesFunctionsInvocationsAdaptiveGroups(limit: 5000, filter: { date_geq: $s, date_leq: $e }) {
      dimensions { date scriptName } sum { requests errors } quantiles { cpuTimeP99 } }
    d1: d1AnalyticsAdaptiveGroups(limit: 5000, filter: { date_geq: $s, date_leq: $e }) {
      dimensions { date databaseId } sum { rowsRead rowsWritten readQueries writeQueries } }
    d1s: d1StorageAdaptiveGroups(limit: 5000, filter: { date_geq: $s, date_leq: $e }) {
      dimensions { date databaseId } max { databaseSizeBytes } }
    kv: kvOperationsAdaptiveGroups(limit: 5000, filter: { date_geq: $s, date_leq: $e }) {
      dimensions { date namespaceId actionType } sum { requests } }
    kvs: kvStorageAdaptiveGroups(limit: 5000, filter: { date_geq: $s, date_leq: $e }) {
      dimensions { date namespaceId } max { byteCount keyCount } }
    doi: durableObjectsInvocationsAdaptiveGroups(limit: 5000, filter: { date_geq: $s, date_leq: $e }) {
      dimensions { date namespaceId } sum { requests errors } }
    dop: durableObjectsPeriodicGroups(limit: 5000, filter: { date_geq: $s, date_leq: $e }) {
      dimensions { date namespaceId } sum { activeTime duration rowsRead rowsWritten } }
    dos: durableObjectsSqlStorageGroups(limit: 5000, filter: { date_geq: $s, date_leq: $e }) {
      dimensions { date namespaceId } max { storedBytes } }
    q: queueMessageOperationsAdaptiveGroups(limit: 5000, filter: { date_geq: $s, date_leq: $e }) {
      dimensions { date queueID actionType } sum { billableOperations } }
    r2o: r2OperationsAdaptiveGroups(limit: 5000, filter: { date_geq: $ms, date_leq: $e }) {
      dimensions { date bucketName actionType } sum { requests } }
    r2s: r2StorageAdaptiveGroups(limit: 5000, filter: { date_geq: $s, date_leq: $e }) {
      dimensions { date bucketName } max { payloadSize metadataSize objectCount } }
    ai: aiInferenceAdaptiveGroups(limit: 5000, filter: { date_geq: $s, date_leq: $e }) {
      dimensions { date } sum { totalNeurons } }
  } }
}`;

// Tách truy vấn gộp thành từng dataset để chạy riêng khi truy vấn gộp lỗi.
function splitQuery() {
  const body = GQL.slice(GQL.indexOf('{ accounts(') + 2, GQL.lastIndexOf('} }'));
  const head = body.slice(0, body.indexOf('{') + 1);
  const parts = body.slice(body.indexOf('{') + 1).trim().split(/\n(?=\s{4}\w+: )/).map((p) => p.trim()).filter(Boolean);
  return parts.map((p) => ({
    alias: p.slice(0, p.indexOf(':')),
    query: `query Usage($a: string!, $s: Date!, $e: Date!, $ms: Date!) { viewer { ${head} ${p} } } }`,
  }));
}

async function graphql(token, accountId, now, counter) {
  const today = isoDate(now);
  const variables = {
    a: accountId,
    s: isoDate(addDays(now, -30)),
    e: today,
    ms: `${today.slice(0, 7)}-01`,
  };

  // Endpoint GraphQL báo lỗi trong body.errors, không qua success=false như REST.
  const unwrap = async (query) => {
    counter.used += 1;
    try {
      const res = await fetch(`${API}/graphql`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
      });
      const body = await res.json().catch(() => null);
      if (body?.errors?.length) return { ok: false, error: body.errors.map((e) => e.message).join('; ') };
      if (!res.ok || !body?.data) return { ok: false, error: `HTTP ${res.status}` };
      return { ok: true, data: body.data };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  };

  const all = await unwrap(GQL);
  if (all.ok) return { ok: true, data: all.data.viewer.accounts[0] || {}, errors: {} };
  if (/budget|rate limit/i.test(all.error)) return { ok: false, error: all.error, data: {}, errors: {} };

  // Truy vấn gộp lỗi (thường do một dataset không có quyền hoặc đổi schema): chạy từng phần.
  const data = {};
  const errors = {};
  for (const part of splitQuery()) {
    const r = await unwrap(part.query);
    if (r.ok) data[part.alias] = r.data.viewer.accounts[0]?.[part.alias] || [];
    else errors[part.alias] = r.error;
  }
  const ok = Object.keys(data).length > 0;
  return { ok, data, errors, error: ok ? null : all.error };
}

export async function collect(env, now = new Date()) {
  const acc = env.ACCOUNT_ID;
  const counter = { used: 0 };
  const call = client(env.CF_API_TOKEN, counter);
  const a = `/accounts/${acc}`;

  const [account, scripts, domains, subdomain, d1, kv, r2, pages, queues, durableObjects, zones, subscriptions, gql] = await Promise.all([
    call(a),
    call(`${a}/workers/scripts`),
    call(`${a}/workers/domains`),
    call(`${a}/workers/subdomain`),
    call(`${a}/d1/database?per_page=100`),
    call(`${a}/storage/kv/namespaces?per_page=100`),
    call(`${a}/r2/buckets?per_page=100`),
    call(`${a}/pages/projects`),
    call(`${a}/queues`),
    call(`${a}/workers/durable_objects/namespaces?per_page=100`),
    call(`/zones?account.id=${acc}&per_page=50`),
    call(`${a}/subscriptions`),
    graphql(env.CF_API_TOKEN, acc, now, counter),
  ]);

  // Tính hạn mức subrequest còn lại (an toàn dưới trần 50 của gói Free).
  const remaining = Math.max(0, FREE_SUBREQUEST_BUDGET - counter.used);
  const pageList = pages.ok ? pages.result : [];
  const pageLimit = Math.min(pageList.length, Math.min(12, remaining));
  const schedBudget = Math.max(0, Math.min(MAX_SCHEDULE_LOOKUPS, remaining - pageLimit));

  // Ưu tiên lấy lịch cron cho các Worker vừa sửa gần nhất để không bỏ sót Worker đang dùng.
  const scriptNames = scripts.ok
    ? [...scripts.result]
        .sort((x, y) => String(y.modified_on || '').localeCompare(String(x.modified_on || '')))
        .map((s) => s.id)
    : [];
  const monthStart = `${isoDate(now).slice(0, 7)}-01`;
  const [schedules, deployments] = await Promise.all([
    Promise.all(scriptNames.slice(0, schedBudget).map(async (name) => [name, await call(`${a}/workers/scripts/${encodeURIComponent(name)}/schedules`)])),
    Promise.all(pageList.slice(0, pageLimit).map(async (p) => [p.name, await call(`${a}/pages/projects/${encodeURIComponent(p.name)}/deployments?per_page=25`)])),
  ]);

  return {
    now: now.toISOString(),
    monthStart,
    subrequestsUsed: counter.used,
    account, scripts, domains, subdomain, d1, kv, r2, pages, queues, durableObjects, zones, subscriptions,
    schedules: Object.fromEntries(schedules),
    schedulesChecked: Math.min(scriptNames.length, schedBudget),
    schedulesTruncated: scriptNames.length > schedBudget,
    deployments: Object.fromEntries(deployments),
    gql,
  };
}
