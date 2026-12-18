// Biến dữ liệu thô (collect.js) thành bản tóm tắt cho giao diện: mức dùng so với hạn mức,
// dự báo khi nào chạm hạn mức, cảnh báo sức khoẻ vận hành và danh sách tài nguyên đang chạy.

import {
  FREE, PAID, COUNTS, FREE_CPU_MS, R2_CLASS_A, R2_CLASS_B, PERMISSIONS, CHECKED_ON,
  OBS_STORAGE_FACTOR, OBS_ESTIMATE, WORKERS_PAID_BASE_USD, r2StoragePrice,
} from './limits.js';
import { isoDate, addDays } from './collect.js';

const DAY = 86_400_000;
const STORAGE_ETA_MAX_DAYS = 365;

// GraphQL trả id KV / Queue dạng UUID có gạch, REST có thể trả không gạch.
const nid = (id) => String(id || '').replace(/-/g, '').toLowerCase();

const clamp01 = (v, fallback = 1) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
};

// ---------- tiện ích chuỗi thời gian ----------

class Series {
  constructor() { this.map = new Map(); }
  add(date, v) { this.map.set(date, (this.map.get(date) || 0) + (Number(v) || 0)); }
  get(date) { return this.map.get(date) || 0; }
  sumFrom(start) { let s = 0; for (const [d, v] of this.map) if (d >= start) s += v; return s; }
  has(date) { return this.map.has(date); }
  get size() { return this.map.size; }
  points(dates) { return dates.map((d) => ({ date: d, value: this.get(d) })); }
}

// Cho dữ liệu dạng "max theo ngày, theo tài nguyên": tổng các tài nguyên cho từng ngày.
function snapshotSeries(rows, idOf, valueOf) {
  const perDay = new Map();
  for (const r of rows) {
    const d = r.dimensions.date;
    if (!perDay.has(d)) perDay.set(d, new Map());
    perDay.get(d).set(idOf(r), valueOf(r));
  }
  const series = new Series();
  for (const [d, m] of perDay) for (const v of m.values()) series.add(d, v);
  // Giá trị mới nhất của từng tài nguyên (ngày gần nhất có dữ liệu).
  const latest = new Map();
  for (const d of [...perDay.keys()].sort()) for (const [id, v] of perDay.get(d)) latest.set(id, v);
  return { series, latest };
}

const top = (map, nameOf, n = 5) => [...map.entries()]
  .filter(([, v]) => v > 0)
  .sort((a, b) => b[1] - a[1])
  .slice(0, n)
  .map(([id, v]) => ({ name: nameOf(id), value: v }));

function addTo(map, key, v) { map.set(key, (map.get(key) || 0) + (Number(v) || 0)); }

// ---------- Observability ----------

export function summarizeObservability(obs) {
  if (!obs || !obs.enabled) return { enabled: false, logs: false, traces: false, logRate: 0, traceRate: 0 };
  const baseRate = clamp01(obs.head_sampling_rate, 1);
  // Nếu không khai báo logs riêng (cấu hình kiểu cũ chỉ bật observability.enabled), mặc định logs bật.
  const logsEnabled = obs.logs ? obs.logs.enabled !== false : true;
  const invocationLogs = obs.logs ? obs.logs.invocation_logs !== false : true;
  const logRate = logsEnabled ? clamp01(obs.logs?.head_sampling_rate, baseRate) : 0;
  const tracesEnabled = obs.traces?.enabled === true;
  const traceRate = tracesEnabled ? clamp01(obs.traces?.head_sampling_rate, baseRate) : 0;
  return {
    enabled: logsEnabled || tracesEnabled,
    logs: logsEnabled,
    invocationLogs,
    traces: tracesEnabled,
    logRate,
    traceRate,
  };
}

// Cloudflare chưa có API báo dung lượng log thật, nên ước tính từ số liệu request của từng Worker.
//   sum: tổng một ngày của một Worker, từ workersInvocationsAdaptive
//        { requests, errors, subrequests, cpuTimeUs }
//   obs: cài đặt observability của Worker đó từ REST /workers/scripts
// Trả về số byte (JSON chưa nén) ước tính Cloudflare sẽ tính là "nạp vào" trong ngày đó.
export function estimateLogBytes(sum, obs) {
  const cfg = summarizeObservability(obs);
  if (!cfg.enabled) return 0;
  const reqs = Math.max(0, Number(sum?.requests) || 0);
  if (reqs <= 0) return 0;
  const errs = Math.max(0, Math.min(reqs, Number(sum?.errors) || 0));
  const subs = Math.max(0, Number(sum?.subrequests) || 0);
  const avgSub = subs / reqs;

  let bytes = 0;
  if (cfg.logs && cfg.logRate > 0) {
    // Nếu tắt invocation_logs thì chỉ ước tính log phát sinh khi có lỗi hoặc console tối thiểu.
    const perReq = cfg.invocationLogs
      ? OBS_ESTIMATE.logBaseBytes + Math.min(avgSub, 50) * OBS_ESTIMATE.logPerSubrequestBytes
      : OBS_ESTIMATE.logBaseBytes * 0.2;
    bytes += reqs * cfg.logRate * perReq + errs * cfg.logRate * OBS_ESTIMATE.logErrorExtraBytes;
  }
  if (cfg.traces && cfg.traceRate > 0) {
    const perTrace = OBS_ESTIMATE.traceBaseBytes + Math.min(avgSub, 50) * OBS_ESTIMATE.tracePerSubrequestBytes;
    bytes += reqs * cfg.traceRate * perTrace;
  }
  return Math.round(bytes);
}

// ---------- gói ----------

function detectPlan(subs) {
  if (!subs.ok) {
    return { kind: 'unknown', label: 'Workers Free (giả định)', note: `Chưa đọc được gói vì token thiếu quyền "${PERMISSIONS.subscriptions}". Đang tính theo gói Free.` };
  }
  const workers = (subs.result || []).find((s) => {
    const text = `${s.rate_plan?.id || ''} ${s.rate_plan?.public_name || ''} ${s.product?.name || ''}`;
    return /workers?[\s_-]*(paid|standard|bundled|unbound)/i.test(text);
  });
  if (!workers) return { kind: 'free', label: 'Workers Free' };
  return { kind: 'paid', label: 'Workers Paid', periodStart: workers.current_period_start, periodEnd: workers.current_period_end };
}

// ---------- chỉ số ----------

function buildMetrics(raw, names, ctx) {
  const g = raw.gql.data || {};
  const has = (alias) => Array.isArray(g[alias]) && !raw.gql.errors?.[alias];
  const m = {};
  const metric = (key, available) => (m[key] = { series: new Series(), today: new Map(), period: new Map(), available });
  const track = (key, date, id, v) => {
    const x = m[key];
    x.series.add(date, v);
    if (date === ctx.today) addTo(x.today, id, v);
    if (date >= ctx.periodStart) addTo(x.period, id, v);
  };

  // Workers + Pages Functions dùng chung hạn mức request.
  metric('workers.requests', has('w'));
  metric('workers.cpuMs', has('w'));
  for (const r of g.w || []) {
    const { date, scriptName } = r.dimensions;
    track('workers.requests', date, scriptName, r.sum.requests);
    track('workers.cpuMs', date, scriptName, r.sum.cpuTimeUs / 1000);
  }
  for (const r of g.pf || []) track('workers.requests', r.dimensions.date, `Pages: ${r.dimensions.scriptName}`, r.sum.requests);

  // KV theo loại thao tác.
  for (const t of ['read', 'write', 'delete', 'list']) metric(`kv.${t}`, has('kv'));
  for (const r of g.kv || []) {
    const key = `kv.${r.dimensions.actionType}`;
    if (m[key]) track(key, r.dimensions.date, nid(r.dimensions.namespaceId), r.sum.requests);
  }

  metric('d1.rowsRead', has('d1'));
  metric('d1.rowsWritten', has('d1'));
  for (const r of g.d1 || []) {
    track('d1.rowsRead', r.dimensions.date, r.dimensions.databaseId, r.sum.rowsRead);
    track('d1.rowsWritten', r.dimensions.date, r.dimensions.databaseId, r.sum.rowsWritten);
  }

  metric('do.requests', has('doi'));
  for (const r of g.doi || []) track('do.requests', r.dimensions.date, nid(r.dimensions.namespaceId), r.sum.requests);
  for (const k of ['do.duration', 'do.rowsRead', 'do.rowsWritten']) metric(k, has('dop'));
  for (const r of g.dop || []) {
    const { date } = r.dimensions;
    const ns = nid(r.dimensions.namespaceId);
    track('do.duration', date, ns, r.sum.duration); // đơn vị GB-s (đã đối chiếu: activeTime × 0,128 GB)
    track('do.rowsRead', date, ns, r.sum.rowsRead);
    track('do.rowsWritten', date, ns, r.sum.rowsWritten);
  }

  // Queues: tổng thao tác tính phí (WriteMessage, ReadMessage, DeleteMessage).
  metric('queues.ops', has('q'));
  m['queues.ops'].byQueueAction = new Map();
  for (const r of g.q || []) {
    const { date, queueID, actionType } = r.dimensions;
    const qid = nid(queueID);
    const ops = Number(r.sum.billableOperations) || 0;
    track('queues.ops', date, qid, ops);
    if (date === ctx.today) {
      const qa = m['queues.ops'].byQueueAction.get(qid) || { write: 0, read: 0, del: 0 };
      if (actionType === 'WriteMessage') qa.write += ops;
      else if (actionType === 'ReadMessage') qa.read += ops;
      else if (actionType === 'DeleteMessage') qa.del += ops;
      m['queues.ops'].byQueueAction.set(qid, qa);
    }
  }

  // Observability: chỉ tính Worker đang bật log hoặc trace.
  const observed = new Map((raw.scripts.ok ? raw.scripts.result : [])
    .filter((s) => summarizeObservability(s.observability).enabled)
    .map((s) => [s.id, s.observability]));
  metric('obs.ingest', has('w') && raw.scripts.ok);
  metric('obs.storage', has('w') && raw.scripts.ok);
  for (const r of g.w || []) {
    const obs = observed.get(r.dimensions.scriptName);
    if (!obs) continue;
    const bytes = estimateLogBytes(r.sum, obs);
    track('obs.ingest', r.dimensions.date, r.dimensions.scriptName, bytes);
    track('obs.storage', r.dimensions.date, r.dimensions.scriptName, bytes * OBS_STORAGE_FACTOR);
  }

  metric('ai.neurons', has('ai'));
  for (const r of g.ai || []) track('ai.neurons', r.dimensions.date, 'Workers AI', r.sum.totalNeurons);

  // R2: dữ liệu GraphQL chỉ lấy từ đầu tháng dương lịch.
  metric('r2.classA', has('r2o'));
  metric('r2.classB', has('r2o'));
  for (const r of g.r2o || []) {
    const { date, bucketName, actionType } = r.dimensions;
    const key = R2_CLASS_A.has(actionType) ? 'r2.classA' : R2_CLASS_B.has(actionType) ? 'r2.classB' : null;
    if (key) track(key, date, bucketName || '(cấp tài khoản)', r.sum.requests);
  }

  // Dung lượng: lấy giá trị lớn nhất mỗi ngày.
  const storage = (key, rows, idOf, valueOf, available) => {
    const { series, latest } = snapshotSeries(rows, idOf, valueOf);
    m[key] = { series, latest, available, today: latest, period: latest };
  };
  storage('kv.storage', g.kvs || [], (r) => nid(r.dimensions.namespaceId), (r) => r.max.byteCount, has('kvs'));
  storage('do.storage', g.dos || [], (r) => nid(r.dimensions.namespaceId), (r) => r.max.storedBytes, has('dos'));
  storage('r2.storage', g.r2s || [], (r) => r.dimensions.bucketName, (r) => r.max.payloadSize + r.max.metadataSize, has('r2s'));
  storage('d1.storage', g.d1s || [], (r) => r.dimensions.databaseId, (r) => r.max.databaseSizeBytes, has('d1s'));
  // Dung lượng D1 hiện tại: REST chính xác hơn số liệu theo ngày.
  if (raw.d1.ok) {
    m['d1.storage'].latest = new Map(raw.d1.result.map((db) => [db.uuid, db.file_size || 0]));
    m['d1.storage'].today = m['d1.storage'].latest;
    m['d1.storage'].available = true;
  }

  // Pages: số lượt build trong tháng (đếm deployment tạo từ đầu tháng).
  const builds = new Map();
  let buildsTruncated = false;
  for (const [project, res] of Object.entries(raw.deployments || {})) {
    if (!res.ok) continue;
    const inMonth = res.result.filter((d) => (d.created_on || '').slice(0, 10) >= ctx.monthStart);
    builds.set(project, inMonth.length);
    if (inMonth.length === res.result.length && res.info?.total_count > res.result.length) buildsTruncated = true;
  }
  const buildSeries = new Series();
  for (const res of Object.values(raw.deployments || {})) {
    for (const d of res.ok ? res.result : []) buildSeries.add((d.created_on || '').slice(0, 10), 1);
  }
  m['pages.builds'] = { series: buildSeries, today: builds, period: builds, available: raw.pages.ok, truncated: buildsTruncated };

  // Tên hiển thị cho từng nhóm id.
  for (const k of ['workers.requests', 'workers.cpuMs', 'obs.ingest', 'obs.storage']) m[k].nameOf = (id) => names.script(id);
  for (const k of ['kv.read', 'kv.write', 'kv.delete', 'kv.list', 'kv.storage']) m[k].nameOf = names.kv;
  for (const k of ['d1.rowsRead', 'd1.rowsWritten', 'd1.storage']) m[k].nameOf = names.d1;
  for (const k of ['do.requests', 'do.duration', 'do.rowsRead', 'do.rowsWritten', 'do.storage']) m[k].nameOf = names.do;
  m['queues.ops'].nameOf = names.queue;
  for (const k of ['r2.classA', 'r2.classB', 'r2.storage', 'pages.builds', 'ai.neurons']) m[k].nameOf = (id) => id;
  return m;
}

// ---------- đồng hồ đo ----------

function evaluate(def, metric, ctx) {
  const effectiveDef = def.key === 'r2.storage' ? { ...def, price: r2StoragePrice(ctx.today) } : def;
  const out = { ...effectiveDef, used: 0, projected: null, peak: null, eta: null, cost: null, status: 'ok', breakdown: [], spark: [] };
  if (!metric || !metric.available) return { ...out, status: 'nodata' };

  const { series } = metric;
  if (effectiveDef.period === 'day') {
    out.used = series.get(ctx.today);
    if (ctx.dayFraction >= 0.15 && out.used > 0) out.projected = out.used / ctx.dayFraction;
    let peak = null;
    for (const d of ctx.dates) {
      if (d === ctx.today) continue;
      const v = series.get(d);
      if (!peak || v > peak.value) peak = { date: d, value: v };
    }
    out.peak = peak && peak.value > 0 ? peak : null;
    if (out.used > 0 && out.used < effectiveDef.limit && out.projected > effectiveDef.limit) {
      out.eta = new Date(ctx.dayStart + (effectiveDef.limit / out.used) * (ctx.now - ctx.dayStart)).toISOString();
    }
    out.breakdown = top(metric.today, metric.nameOf);
    out.spark = series.points(ctx.dates);
  } else if (effectiveDef.period === 'month') {
    out.used = series.sumFrom(ctx.periodStart);
    if (ctx.periodFraction >= 0.1 && out.used > 0) out.projected = out.used / ctx.periodFraction;
    if (out.used > 0 && out.used < effectiveDef.limit && out.projected > effectiveDef.limit) {
      out.eta = new Date(ctx.periodStartMs + (effectiveDef.limit / out.used) * (ctx.now - ctx.periodStartMs)).toISOString();
    }
    out.breakdown = top(metric.period, metric.nameOf);
    out.spark = series.points(ctx.dates.filter((d) => d >= ctx.periodStart));
    if (metric.truncated) out.note = 'Có thể còn nhiều hơn (chỉ đếm 25 lần deploy gần nhất mỗi dự án).';
  } else {
    // Dung lượng: giá trị hiện tại, tốc độ tăng/ngày theo 31 ngày, ngày dự kiến đầy.
    out.used = [...(metric.latest || new Map()).values()].reduce((a, b) => a + b, 0);
    const pts = ctx.dates.filter((d) => series.has(d)).map((d) => ({ d, v: series.get(d) }));
    if (pts.length >= 3) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      const days = (Date.parse(last.d) - Date.parse(first.d)) / DAY;
      const perDay = days > 0 ? (last.v - first.v) / days : 0;
      out.growthPerDay = perDay;
      const daysLeft = perDay > 0 ? (effectiveDef.limit - out.used) / perDay : Infinity;
      if (out.used < effectiveDef.limit && daysLeft <= STORAGE_ETA_MAX_DAYS) {
        out.eta = new Date(ctx.now + daysLeft * DAY).toISOString();
      }
    }
    out.breakdown = top(metric.latest || new Map(), metric.nameOf);
    out.spark = series.points(ctx.dates);
  }

  const basis = Math.max(out.used, out.projected || 0);
  out.pct = out.used / effectiveDef.limit;
  out.projectedPct = out.projected ? out.projected / effectiveDef.limit : null;
  out.peakPct = out.peak ? out.peak.value / effectiveDef.limit : null;

  if (out.used >= effectiveDef.limit) out.status = 'over';
  else if (out.pct >= 0.85 || (out.projected && out.projected >= effectiveDef.limit)) out.status = 'danger';
  else if (out.pct >= 0.6 || (out.projected && out.projected >= 0.8 * effectiveDef.limit) || (out.peakPct && out.peakPct >= 0.85)) out.status = 'warn';
  else if (out.used === 0 && !out.peak && !(out.spark || []).some((p) => p.value > 0)) out.status = 'idle';

  if (effectiveDef.price && basis > effectiveDef.limit) {
    const over = Math.ceil((basis - effectiveDef.limit) / effectiveDef.unitSize) * effectiveDef.unitSize;
    out.cost = over * effectiveDef.price;
  }
  return out;
}

// ---------- tài nguyên ----------

function inventory(raw, metrics, ctx) {
  const ok = (r) => (r.ok ? r.result || [] : []);
  const g = raw.gql.data || {};
  const limits = ctx.plan.kind === 'paid' ? COUNTS.paid : COUNTS.free;

  // Số liệu theo Worker: hôm nay, 7 ngày, 30 ngày, lỗi, subrequests, CPU p99.
  const perScript = new Map();
  const weekStart = isoDate(addDays(new Date(ctx.now), -6));
  for (const r of g.w || []) {
    const { date, scriptName } = r.dimensions;
    const s = perScript.get(scriptName) || {
      today: 0, errorsToday: 0, subrequestsToday: 0,
      week: 0, errorsWeek: 0, month: 0,
      cpuP99: null, cpuP99Date: null,
    };
    const reqs = Number(r.sum.requests) || 0;
    const errs = Number(r.sum.errors) || 0;
    const subs = Number(r.sum.subrequests) || 0;
    if (date === ctx.today) { s.today += reqs; s.errorsToday += errs; s.subrequestsToday += subs; }
    if (date >= weekStart) { s.week += reqs; s.errorsWeek += errs; }
    s.month += reqs;
    if (reqs > 0 && (!s.cpuP99Date || date > s.cpuP99Date)) {
      s.cpuP99 = r.quantiles.cpuTimeP99 / 1000;
      s.cpuP99Date = date;
    }
    perScript.set(scriptName, s);
  }

  const domains = ok(raw.domains);
  const doNs = ok(raw.durableObjects);
  const workers = ok(raw.scripts).map((s) => {
    const stats = perScript.get(s.id) || {};
    const sched = raw.schedules[s.id];
    const crons = sched?.ok ? (sched.result?.schedules || []).map((x) => x.cron) : null;
    const obs = summarizeObservability(s.observability);
    const reqToday = stats.today || 0;
    const errToday = stats.errorsToday || 0;
    const errRateToday = reqToday > 0 ? errToday / reqToday : 0;
    const avgSubToday = reqToday > 0 ? (stats.subrequestsToday || 0) / reqToday : 0;
    const reqMonth = stats.month || 0;
    return {
      name: s.id,
      modified: s.modified_on,
      created: s.created_on,
      handlers: s.handlers || [],
      crons,
      domains: domains.filter((d) => d.service === s.id).map((d) => d.hostname),
      durableObjects: doNs.filter((n) => n.script === s.id).map((n) => n.class),
      observability: obs,
      requestsToday: reqToday,
      errorsToday: errToday,
      errorRateToday: errRateToday,
      avgSubrequestsToday: avgSubToday,
      requestsWeek: stats.week || 0,
      errorsWeek: stats.errorsWeek || 0,
      requestsMonth: reqMonth,
      cpuP99: stats.cpuP99,
      cpuWarn: stats.cpuP99 != null && stats.cpuP99 >= FREE_CPU_MS * 0.7,
      errorWarn: errToday >= 5 || (reqToday >= 20 && errRateToday >= 0.05),
      subrequestWarn: ctx.plan.kind !== 'paid' && avgSubToday >= limits.subrequests * 0.7,
      dormant: reqMonth === 0 && (!crons || crons.length === 0),
    };
  }).sort((a, b) => b.requestsWeek - a.requestsWeek || a.name.localeCompare(b.name));

  const known = new Set(workers.map((w) => w.name));
  const orphans = [...perScript.entries()]
    .filter(([name, s]) => !known.has(name) && !name.startsWith('__') && s.week > 0)
    .map(([name, s]) => ({ name, requestsWeek: s.week, requestsToday: s.today }));

  const d1Read = metrics['d1.rowsRead'].today;
  const d1Written = metrics['d1.rowsWritten'].today;
  const d1 = ok(raw.d1).map((db) => {
    const size = db.file_size || 0;
    const dbPct = size / limits.d1MaxDbBytes;
    return {
      name: db.name, id: db.uuid, size, created: db.created_at,
      maxDbBytes: limits.d1MaxDbBytes,
      dbPct,
      sizeWarn: dbPct >= 0.7,
      sizeOver: dbPct >= 1,
      rowsReadToday: d1Read.get(db.uuid) || 0,
      rowsWrittenToday: d1Written.get(db.uuid) || 0,
    };
  }).sort((a, b) => b.size - a.size);

  const kvLatest = metrics['kv.storage'].latest || new Map();
  const kvKeys = new Map();
  for (const r of [...(g.kvs || [])].sort((a, b) => a.dimensions.date.localeCompare(b.dimensions.date))) {
    kvKeys.set(nid(r.dimensions.namespaceId), r.max.keyCount);
  }
  const kv = ok(raw.kv).map((n) => {
    const id = nid(n.id);
    return {
      name: n.title, id: n.id, size: kvLatest.get(id) || 0, keys: kvKeys.get(id) ?? null,
      readsToday: metrics['kv.read'].today.get(id) || 0, writesToday: metrics['kv.write'].today.get(id) || 0,
    };
  }).sort((a, b) => b.size - a.size);

  const r2Latest = metrics['r2.storage'].latest || new Map();
  const r2Objects = new Map();
  for (const r of [...(g.r2s || [])].sort((a, b) => a.dimensions.date.localeCompare(b.dimensions.date))) {
    r2Objects.set(r.dimensions.bucketName, r.max.objectCount);
  }
  const r2 = (raw.r2.ok ? raw.r2.result?.buckets || [] : []).map((b) => ({
    name: b.name, created: b.creation_date, location: b.location, storageClass: b.storage_class,
    size: r2Latest.get(b.name) || 0, objects: r2Objects.get(b.name) ?? null,
    classA: metrics['r2.classA'].period.get(b.name) || 0, classB: metrics['r2.classB'].period.get(b.name) || 0,
  }));

  const doLatest = metrics['do.storage'].latest || new Map();
  const durableObjects = doNs.map((n) => ({
    name: n.name, id: n.id, className: n.class, script: n.script, sqlite: !!n.use_sqlite,
    requestsToday: metrics['do.requests'].today.get(nid(n.id)) || 0, size: doLatest.get(nid(n.id)) || 0,
  }));

  const qByAction = metrics['queues.ops'].byQueueAction || new Map();
  const queues = ok(raw.queues).map((q) => {
    const id = nid(q.queue_id);
    const act = qByAction.get(id) || { write: 0, read: 0, del: 0 };
    return {
      name: q.queue_name,
      id: q.queue_id,
      producers: q.producers_total_count ?? q.producers?.length ?? 0,
      consumers: q.consumers_total_count ?? q.consumers?.length ?? 0,
      opsToday: metrics['queues.ops'].today.get(id) || 0,
      opsPeriod: metrics['queues.ops'].period.get(id) || 0,
      writesToday: act.write,
      readsToday: act.read,
      deletesToday: act.del,
    };
  }).sort((a, b) => b.opsPeriod - a.opsPeriod || a.name.localeCompare(b.name));

  const builds = metrics['pages.builds'].period;
  const pages = ok(raw.pages).map((p) => {
    const deps = raw.deployments[p.name];
    const latest = deps?.ok ? deps.result[0] : null;
    const status = latest?.latest_stage?.status || null;
    return {
      name: p.name, domains: p.domains || [], created: p.created_on, branch: p.production_branch,
      lastDeploy: latest?.created_on || null, lastStatus: status,
      deployFailed: status === 'failure',
      buildsMonth: builds.get(p.name) || 0,
    };
  });

  const zones = ok(raw.zones).map((z) => ({
    id: z.id,
    name: z.name, status: z.status, plan: z.plan?.name || '',
    hostnames: domains.filter((d) => d.zone_name === z.name).map((d) => ({ host: d.hostname, service: d.service })),
  }));

  const cronCount = workers.reduce((n, w) => n + (w.crons?.length || 0), 0);
  const counts = [
    { label: 'Worker', used: workers.length, limit: limits.workers },
    { label: 'Cron trigger', used: cronCount, limit: limits.crons, note: raw.schedulesTruncated ? `chỉ đếm ${raw.schedulesChecked || 25} Worker gần nhất` : null },
    { label: 'D1', used: d1.length, limit: limits.d1 },
    { label: 'KV namespace', used: kv.length, limit: limits.kv },
    { label: 'R2 bucket', used: r2.length },
    { label: 'Durable Object', used: durableObjects.length },
    { label: 'Pages', used: pages.length },
    { label: 'Queue', used: queues.length, limit: limits.queues },
    { label: 'Tên miền', used: zones.length },
  ];

  return {
    subdomain: raw.subdomain.ok ? raw.subdomain.result?.subdomain : null,
    workers, orphans, pages, d1, kv, r2, durableObjects, queues, zones, counts,
  };
}

// ---------- tổng hợp ----------

export function analyze(raw) {
  const now = Date.parse(raw.now);
  const today = raw.now.slice(0, 10);
  const dayStart = Date.parse(`${today}T00:00:00Z`);
  const plan = detectPlan(raw.subscriptions);

  // Kỳ tính tháng: theo kỳ hoá đơn Workers Paid nếu có, không thì theo tháng dương lịch.
  let periodStart = raw.monthStart;
  if (plan.kind === 'paid' && plan.periodStart) {
    const ps = plan.periodStart.slice(0, 10);
    if (ps > isoDate(addDays(new Date(now), -31))) periodStart = ps;
  }
  const periodStartMs = Date.parse(`${periodStart}T00:00:00Z`);
  const monthEnd = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() + 1, 1);
  const periodEndMs = plan.kind === 'paid' && plan.periodEnd ? Date.parse(plan.periodEnd) : monthEnd;

  const dates = [];
  for (let i = 30; i >= 0; i--) dates.push(isoDate(addDays(new Date(now), -i)));

  const ctx = {
    now, today, dayStart, dates, plan, monthStart: raw.monthStart, periodStart, periodStartMs,
    dayFraction: (now - dayStart) / DAY,
    periodFraction: Math.min(1, (now - periodStartMs) / Math.max(DAY, periodEndMs - periodStartMs)),
  };

  // Bảng tra tên.
  const d1Names = new Map((raw.d1.ok ? raw.d1.result : []).map((d) => [d.uuid, d.name]));
  const kvNames = new Map((raw.kv.ok ? raw.kv.result : []).map((n) => [nid(n.id), n.title]));
  const doNames = new Map((raw.durableObjects.ok ? raw.durableObjects.result : []).map((n) => [nid(n.id), `${n.script} · ${n.class}`]));
  const queueNames = new Map((raw.queues.ok ? raw.queues.result : []).map((q) => [nid(q.queue_id), q.queue_name]));
  const scriptNames = new Set((raw.scripts.ok ? raw.scripts.result : []).map((s) => s.id));
  const names = {
    script: (id) => (scriptNames.has(id) || id.startsWith('Pages: ') ? id : `${id} (không còn trong tài khoản)`),
    d1: (id) => d1Names.get(id) || `${id.slice(0, 8)}… (đã xoá)`,
    kv: (id) => kvNames.get(id) || `${id.slice(0, 8)}… (đã xoá)`,
    do: (id) => doNames.get(id) || `${id.slice(0, 8)}…`,
    queue: (id) => queueNames.get(id) || `${id.slice(0, 8)}… (đã xoá)`,
  };

  const metrics = buildMetrics(raw, names, ctx);
  const defs = plan.kind === 'paid' ? PAID : FREE;
  const meters = defs.map((def) => evaluate(def, metrics[def.key], ctx));

  // Request cần sửa quyền token.
  const missing = new Set();
  const problems = [];
  for (const [key, perm] of Object.entries(PERMISSIONS)) {
    const r = key === 'graphql' ? raw.gql
      : key === 'schedules' ? Object.values(raw.schedules || {}).find((x) => !x.ok) || { ok: true }
        : raw[key];
    if (!r || r.ok) continue;
    if (key === 'subscriptions') continue; // đã báo ở phần gói
    if (/10000|9109|403|Authentication|permission/i.test(`${r.status} ${r.error}`)) missing.add(perm);
    else problems.push(`${key}: ${r.error}`);
  }
  for (const [alias, err] of Object.entries(raw.gql.errors || {})) problems.push(`GraphQL ${alias}: ${err}`);
  if (!raw.gql.ok && raw.gql.error) problems.push(`GraphQL: ${raw.gql.error}`);

  const order = { over: 0, danger: 1, warn: 2, ok: 3, idle: 4, nodata: 5 };
  const attention = meters.filter((x) => ['over', 'danger', 'warn'].includes(x.status)).sort((a, b) => order[a.status] - order[b.status]);
  const inv = inventory(raw, metrics, ctx);
  const cpuHot = plan.kind === 'paid' ? [] : inv.workers.filter((w) => w.cpuWarn);
  const errorHot = inv.workers.filter((w) => w.errorWarn);
  const subrequestHot = plan.kind === 'paid' ? [] : inv.workers.filter((w) => w.subrequestWarn);
  const d1Hot = inv.d1.filter((db) => db.sizeWarn);
  const failedPages = inv.pages.filter((p) => p.deployFailed);
  const dormantCount = inv.workers.filter((w) => w.dormant).length;
  const observedWorkersCount = inv.workers.filter((w) => w.observability?.enabled).length;

  const overageUsd = meters.reduce((s, x) => s + (x.cost || 0), 0);
  const baseFeeUsd = plan.kind === 'paid' ? WORKERS_PAID_BASE_USD : 0;

  return {
    generatedAt: raw.now,
    checkedOn: CHECKED_ON,
    subrequestsUsed: raw.subrequestsUsed ?? null,
    account: raw.account.ok ? { id: raw.account.result.id, name: raw.account.result.name, created: raw.account.result.created_on } : null,
    plan,
    resetAt: new Date(dayStart + DAY).toISOString(),
    periodStart,
    meters,
    attention,
    cpuHot,
    alerts: {
      cpuHot: cpuHot.map((w) => ({ name: w.name, cpuP99: w.cpuP99 })),
      errorHot: errorHot.map((w) => ({ name: w.name, errorsToday: w.errorsToday, requestsToday: w.requestsToday, errorRateToday: w.errorRateToday })),
      subrequestHot: subrequestHot.map((w) => ({ name: w.name, avgSubrequestsToday: w.avgSubrequestsToday })),
      d1Hot: d1Hot.map((db) => ({ name: db.name, size: db.size, maxDbBytes: db.maxDbBytes, dbPct: db.dbPct })),
      failedPages: failedPages.map((p) => ({ name: p.name, lastDeploy: p.lastDeploy })),
      dormantCount,
      observedWorkersCount,
    },
    inventory: inv,
    missingPermissions: [...missing],
    problems,
    estimatedCost: overageUsd,
    billing: {
      baseFeeUsd,
      overageUsd,
      totalEstimatedUsd: baseFeeUsd + overageUsd,
    },
  };
}
