// Hạn mức, giá và chính sách của Cloudflare, đối chiếu từ tài liệu chính thức (kiểm tra 2026-12-18):
//   https://developers.cloudflare.com/workers/platform/pricing/
//   https://developers.cloudflare.com/workers/platform/limits/
//   https://developers.cloudflare.com/d1/platform/pricing/
//   https://developers.cloudflare.com/d1/platform/limits/
//   https://developers.cloudflare.com/kv/platform/pricing/
//   https://developers.cloudflare.com/kv/platform/limits/
//   https://developers.cloudflare.com/r2/pricing/
//   https://developers.cloudflare.com/durable-objects/platform/pricing/
//   https://developers.cloudflare.com/queues/platform/pricing/
//   https://developers.cloudflare.com/queues/platform/limits/
//   https://developers.cloudflare.com/workers-ai/platform/pricing/
//   https://developers.cloudflare.com/pages/platform/limits/
//   https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/
//   https://developers.cloudflare.com/observability/pricing/
// Cloudflare đổi giá hoặc hạn mức thì chỉ cần cập nhật file này.

export const CHECKED_ON = '2026-12-18';

// Phí nền gói Workers Paid ($5/tháng).
export const WORKERS_PAID_BASE_USD = 5;

// Observability tính theo dung lượng (GB) từ 01/12/2026; trước đó Workers Logs đếm theo số sự kiện.
export const OBS_PRICING_FROM = '2026-12-01';
// Log được giữ 7 ngày: Cloudflare quy đổi dung lượng lưu ≈ GB nạp trong kỳ × 7/30.
export const OBS_STORAGE_FACTOR = 7 / 30;

// Hệ số ước tính dung lượng Observability (byte JSON chưa nén mỗi request được lấy mẫu).
// Cloudflare chưa có API báo dung lượng log thật; số ước tính dựa theo kích thước sự kiện log/trace phổ biến (~1,5–2 KB).
export const OBS_ESTIMATE = {
  logBaseBytes: 1_500,          // 1 invocation log có cấu trúc (~1,5 KB)
  logPerSubrequestBytes: 180,   // ngữ cảnh fetch/console theo từng subrequest
  logErrorExtraBytes: 850,      // stack trace & thông tin ngoại lệ khi request lỗi
  traceBaseBytes: 1_200,        // span gốc của mỗi trace
  tracePerSubrequestBytes: 400, // span con theo từng subrequest
};

const M = 1_000_000;
const MB = 1024 ** 2;
const GB = 1024 ** 3;

// R2 Standard storage tăng từ $0,015 lên $0,0185 / GB-tháng:
// - Tài khoản pay-as-you-go mới từ 01/01/2027 áp dụng ngay $0,0185.
// - Tài khoản tạo trước 01/01/2027 giữ $0,015 tới 15/03/2027, sau đó chuyển sang $0,0185.
export const R2_PRICE_CHANGE_NEW_FROM = '2027-01-01';
export const R2_PRICE_CHANGE_EXISTING_FROM = '2027-03-15';
export const R2_STORAGE_PRICE_OLD = 0.015 / GB;
export const R2_STORAGE_PRICE_NEW = 0.0185 / GB;
export const r2StoragePrice = (isoDay) => (isoDay >= R2_PRICE_CHANGE_EXISTING_FROM ? R2_STORAGE_PRICE_NEW : R2_STORAGE_PRICE_OLD);

// Hậu quả khi vượt, theo gói.
const FREE_FAIL = 'Vượt thì các thao tác loại này báo lỗi tới 07:00 sáng (giờ VN). Không bị tính tiền.';
const PAID_BILL = 'Vượt phần đã gồm trong gói thì tính thêm phí.';

// key: tên chỉ số do analyze.js tính ra.
// period: 'day' (đặt lại 00:00 UTC), 'month' (theo tháng), 'total' (dung lượng/số lượng).
// price: USD cho mỗi đơn vị vượt; unitSize: đơn vị làm tròn khi tính tiền.
export const FREE = [
  { key: 'workers.requests', group: 'Workers', label: 'Request Workers + Pages Functions', period: 'day', limit: 100_000, unit: 'request',
    onExceed: 'Vượt thì Worker trả lỗi 1027 (hoặc bỏ qua Worker nếu route đặt "fail open") tới 07:00 sáng. Không bị tính tiền.' },
  { key: 'kv.read', group: 'KV', label: 'KV — lượt đọc', period: 'day', limit: 100_000, unit: 'lượt', onExceed: FREE_FAIL },
  { key: 'kv.write', group: 'KV', label: 'KV — lượt ghi', period: 'day', limit: 1_000, unit: 'lượt', onExceed: FREE_FAIL },
  { key: 'kv.delete', group: 'KV', label: 'KV — lượt xoá', period: 'day', limit: 1_000, unit: 'lượt', onExceed: FREE_FAIL },
  { key: 'kv.list', group: 'KV', label: 'KV — lượt list', period: 'day', limit: 1_000, unit: 'lượt', onExceed: FREE_FAIL },
  { key: 'kv.storage', group: 'KV', label: 'KV — dung lượng', period: 'total', limit: 1 * GB, unit: 'bytes', onExceed: 'Đầy thì không ghi thêm được.' },
  { key: 'd1.rowsRead', group: 'D1', label: 'D1 — dòng đọc', period: 'day', limit: 5 * M, unit: 'dòng',
    onExceed: 'Từ 01/09/2026, vượt thì truy vấn D1 báo lỗi tới 07:00 sáng. Không bị tính tiền.' },
  { key: 'd1.rowsWritten', group: 'D1', label: 'D1 — dòng ghi', period: 'day', limit: 100_000, unit: 'dòng',
    onExceed: 'Từ 01/09/2026, vượt thì truy vấn D1 báo lỗi tới 07:00 sáng. Không bị tính tiền.' },
  { key: 'd1.storage', group: 'D1', label: 'D1 — tổng dung lượng', period: 'total', limit: 5 * GB, unit: 'bytes',
    note: 'Tối đa 500 MB mỗi database và 10 database trên gói Free.',
    onExceed: 'Đầy thì không ghi thêm được.' },
  { key: 'do.requests', group: 'Durable Objects', label: 'Durable Objects — request', period: 'day', limit: 100_000, unit: 'request', onExceed: FREE_FAIL },
  { key: 'do.duration', group: 'Durable Objects', label: 'Durable Objects — thời gian chạy', period: 'day', limit: 13_000, unit: 'GB-s', onExceed: FREE_FAIL },
  { key: 'do.rowsRead', group: 'Durable Objects', label: 'Durable Objects — dòng SQLite đọc', period: 'day', limit: 5 * M, unit: 'dòng', onExceed: FREE_FAIL },
  { key: 'do.rowsWritten', group: 'Durable Objects', label: 'Durable Objects — dòng SQLite ghi', period: 'day', limit: 100_000, unit: 'dòng', onExceed: FREE_FAIL },
  { key: 'do.storage', group: 'Durable Objects', label: 'Durable Objects — dung lượng SQLite', period: 'total', limit: 5 * GB, unit: 'bytes', onExceed: 'Đầy thì không ghi thêm được.' },
  { key: 'queues.ops', group: 'Queues', label: 'Queues — thao tác (đọc, ghi, xoá)', period: 'day', limit: 10_000, unit: 'thao tác',
    note: 'Mỗi gói 64 KB tính 1 thao tác; gói Free lưu message cố định 24 giờ.',
    onExceed: FREE_FAIL },
  { key: 'ai.neurons', group: 'Workers AI', label: 'Workers AI — neurons', period: 'day', limit: 10_000, unit: 'neuron', onExceed: FREE_FAIL },
  // R2 tính tiền phần vượt kể cả khi đang ở gói Workers Free.
  { key: 'r2.classA', group: 'R2', label: 'R2 — thao tác loại A (ghi, list)', period: 'month', limit: 1 * M, unit: 'thao tác', price: 4.5 / M, unitSize: M,
    onExceed: 'R2 TÍNH TIỀN phần vượt ($4,50 / triệu thao tác) vào phương thức thanh toán đã lưu, kể cả gói Free.' },
  { key: 'r2.classB', group: 'R2', label: 'R2 — thao tác loại B (đọc)', period: 'month', limit: 10 * M, unit: 'thao tác', price: 0.36 / M, unitSize: M,
    onExceed: 'R2 TÍNH TIỀN phần vượt ($0,36 / triệu thao tác) vào phương thức thanh toán đã lưu, kể cả gói Free.' },
  { key: 'r2.storage', group: 'R2', label: 'R2 — dung lượng', period: 'total', limit: 10 * GB, unit: 'bytes', price: R2_STORAGE_PRICE_OLD, unitSize: GB,
    note: 'Giá Standard vượt 10 GB: $0,015/GB-tháng (tăng lên $0,0185 từ 01/01/2027 gói mới / 15/03/2027 tài khoản cũ).',
    onExceed: 'R2 TÍNH TIỀN phần vượt 10 GB-tháng ($0,015 → $0,0185 / GB-tháng từ 03/2027), kể cả gói Free.' },
  { key: 'pages.builds', group: 'Pages', label: 'Pages — lượt build', period: 'month', limit: 500, unit: 'build', onExceed: 'Vượt thì không build được tới tháng sau.' },
  { key: 'obs.ingest', group: 'Observability', label: 'Observability — log & trace nạp vào (ước tính)', period: 'day', limit: 0.5 * GB, unit: 'bytes',
    note: 'Ước tính (~1,5 KB/log + trace) từ request của các Worker đang bật Observability; tính theo GB từ 01/12/2026.',
    onExceed: 'Vượt 0,5 GB/ngày thì Cloudflare ngừng ghi log/trace tới 07:00 sáng. Worker vẫn chạy, log cũ vẫn xem được 7 ngày. Không tính tiền.' },
];

export const PAID = [
  { key: 'workers.requests', group: 'Workers', label: 'Request Workers + Pages Functions', period: 'month', limit: 10 * M, unit: 'request', price: 0.30 / M, unitSize: M, onExceed: PAID_BILL },
  { key: 'workers.cpuMs', group: 'Workers', label: 'Workers — CPU', period: 'month', limit: 30 * M, unit: 'ms CPU', price: 0.02 / M, unitSize: M, onExceed: PAID_BILL },
  { key: 'kv.read', group: 'KV', label: 'KV — lượt đọc', period: 'month', limit: 10 * M, unit: 'lượt', price: 0.5 / M, unitSize: M, onExceed: PAID_BILL },
  { key: 'kv.write', group: 'KV', label: 'KV — lượt ghi', period: 'month', limit: 1 * M, unit: 'lượt', price: 5 / M, unitSize: M, onExceed: PAID_BILL },
  { key: 'kv.delete', group: 'KV', label: 'KV — lượt xoá', period: 'month', limit: 1 * M, unit: 'lượt', price: 5 / M, unitSize: M, onExceed: PAID_BILL },
  { key: 'kv.list', group: 'KV', label: 'KV — lượt list', period: 'month', limit: 1 * M, unit: 'lượt', price: 5 / M, unitSize: M, onExceed: PAID_BILL },
  { key: 'kv.storage', group: 'KV', label: 'KV — dung lượng', period: 'total', limit: 1 * GB, unit: 'bytes', price: 0.5 / GB, unitSize: GB, onExceed: PAID_BILL },
  { key: 'd1.rowsRead', group: 'D1', label: 'D1 — dòng đọc', period: 'month', limit: 25_000 * M, unit: 'dòng', price: 0.001 / M, unitSize: M, onExceed: PAID_BILL },
  { key: 'd1.rowsWritten', group: 'D1', label: 'D1 — dòng ghi', period: 'month', limit: 50 * M, unit: 'dòng', price: 1 / M, unitSize: M, onExceed: PAID_BILL },
  { key: 'd1.storage', group: 'D1', label: 'D1 — tổng dung lượng', period: 'total', limit: 5 * GB, unit: 'bytes', price: 0.75 / GB, unitSize: GB,
    note: 'Tối đa 10 GB mỗi database; gồm sẵn 100.000 database.', onExceed: PAID_BILL },
  { key: 'do.requests', group: 'Durable Objects', label: 'Durable Objects — request', period: 'month', limit: 1 * M, unit: 'request', price: 0.15 / M, unitSize: M, onExceed: PAID_BILL },
  { key: 'do.duration', group: 'Durable Objects', label: 'Durable Objects — thời gian chạy', period: 'month', limit: 400_000, unit: 'GB-s', price: 12.5 / M, unitSize: M, onExceed: PAID_BILL },
  { key: 'do.rowsRead', group: 'Durable Objects', label: 'Durable Objects — dòng SQLite đọc', period: 'month', limit: 25_000 * M, unit: 'dòng', price: 0.001 / M, unitSize: M, onExceed: PAID_BILL },
  { key: 'do.rowsWritten', group: 'Durable Objects', label: 'Durable Objects — dòng SQLite ghi', period: 'month', limit: 50 * M, unit: 'dòng', price: 1 / M, unitSize: M, onExceed: PAID_BILL },
  { key: 'do.storage', group: 'Durable Objects', label: 'Durable Objects — dung lượng SQLite', period: 'total', limit: 5 * GB, unit: 'bytes', price: 0.2 / GB, unitSize: GB, onExceed: PAID_BILL },
  { key: 'queues.ops', group: 'Queues', label: 'Queues — thao tác (đọc, ghi, xoá)', period: 'month', limit: 1 * M, unit: 'thao tác', price: 0.40 / M, unitSize: M,
    note: 'Mỗi gói 64 KB tính 1 thao tác ($0,40/triệu thao tác vượt); lưu mặc định 4 ngày (tối đa 14 ngày).', onExceed: PAID_BILL },
  { key: 'ai.neurons', group: 'Workers AI', label: 'Workers AI — neurons', period: 'day', limit: 10_000, unit: 'neuron', price: 0.011 / 1000, unitSize: 1000, onExceed: PAID_BILL },
  ...FREE.filter((m) => m.group === 'R2' || m.group === 'Pages'),
  { key: 'obs.ingest', group: 'Observability', label: 'Observability — log & trace nạp vào (ước tính)', period: 'month', limit: 50 * GB, unit: 'bytes',
    price: 0.25 / GB, unitSize: GB, note: 'Ước tính (~1,5 KB/log + trace) từ các Worker bật Observability. Trần an toàn 5 TB/ngày.', onExceed: PAID_BILL },
  { key: 'obs.storage', group: 'Observability', label: 'Observability — dung lượng lưu (ước tính)', period: 'month', limit: 10 * GB, unit: 'bytes',
    price: 0.10 / GB, unitSize: GB, note: 'GB-tháng ≈ GB nạp × 7/30 (giữ log 7 ngày).', onExceed: PAID_BILL },
];

// Hạn mức số lượng và kích thước tài nguyên (không đặt lại theo ngày).
export const COUNTS = {
  free: {
    workers: 100,
    crons: 5,
    cronsPerWorker: 3,
    d1: 10,
    d1MaxDbBytes: 500 * MB,
    kv: 1_000,
    queues: 10_000,
    subrequests: 50,
  },
  paid: {
    workers: 500,
    crons: 1_000,
    cronsPerWorker: 3,
    d1: 100_000,
    d1MaxDbBytes: 10 * GB,
    kv: 1_000,
    queues: 10_000,
    subrequests: 10_000,
  },
};

// Giới hạn CPU cho mỗi request trên gói Free.
export const FREE_CPU_MS = 10;

// Chính sách & mốc thay đổi đáng chú ý của Cloudflare (hiển thị trong mục tham chiếu).
export const POLICIES = [
  {
    tag: 'Từ 01/12/2026',
    severity: 'warn',
    title: 'Observability tính theo GB nạp & GB-tháng lưu',
    detail: 'Dùng chung toàn tài khoản (Workers Logs, Traces, AI Gateway, R2 Access Logs...). Free: 0,5 GB/ngày, lưu 7 ngày, chạm mức thì ngừng nạp tới 07:00 VN. Paid: gồm 50 GB nạp + 10 GB-tháng lưu ($0,25/GB nạp, $0,10/GB-tháng lưu vượt). Giảm head_sampling_rate cho Worker nhiều traffic để tránh tốn quota.',
    url: 'https://developers.cloudflare.com/observability/pricing/',
  },
  {
    tag: 'Từ 01/01 & 15/03/2027',
    severity: 'warn',
    title: 'R2 Standard tăng giá lưu trữ $0,015 → $0,0185 / GB-tháng',
    detail: 'Tài khoản pay-as-you-go mới từ 01/01/2027 áp dụng ngay $0,0185; tài khoản cũ chuyển sang từ 15/03/2027. Hạn mức miễn phí giữ nguyên (10 GB-tháng, 1 triệu loại A, 10 triệu loại B, egress 0$). Lưu ý R2 vẫn tính tiền phần vượt kể cả trên gói Workers Free. Dữ liệu ít đọc có thể chuyển sang Infrequent Access ($0,01/GB-tháng).',
    url: 'https://developers.cloudflare.com/r2/pricing/',
  },
  {
    tag: 'Từ 01/09/2026',
    severity: 'info',
    title: 'D1 siết chặt hạn mức gói Free',
    detail: 'Free: 5 triệu dòng đọc/ngày, 100 nghìn dòng ghi/ngày, tối đa 10 database, 500 MB/database (5 GB tổng). Vượt sẽ báo lỗi tới 07:00 VN. Paid: 25 tỷ dòng đọc, 50 triệu dòng ghi/tháng, 10 GB/database, gồm sẵn 100.000 database.',
    url: 'https://developers.cloudflare.com/d1/platform/limits/',
  },
  {
    tag: 'Hiện hành',
    severity: 'info',
    title: 'Queues có gói Free & giới hạn Cron Paid tăng lên 1.000',
    detail: 'Queues Free có 10.000 thao tác/ngày (lưu 24 giờ); Paid có 1 triệu thao tác/tháng ($0,40/triệu vượt). Cron Triggers: Free tối đa 5/tài khoản (3/Worker), Paid tăng lên 1.000/tài khoản.',
    url: 'https://developers.cloudflare.com/queues/platform/pricing/',
  },
  {
    tag: 'An toàn chi phí',
    severity: 'info',
    title: 'Workers Spending Limit & Workers Builds',
    detail: 'Gói Paid hỗ trợ đặt trần chi tiêu (Workers Spending Limit) trên dash.cloudflare.com để chặn hóa đơn phát sinh ngoài ý muốn. Workers Builds CI/CD: Free 3.000 phút/tháng (1 build đồng thời); Paid 6.000 phút/tháng (+$0,005/phút).',
    url: 'https://developers.cloudflare.com/workers/platform/pricing/',
  },
];

// Phân loại thao tác R2 (https://developers.cloudflare.com/r2/pricing/).
export const R2_CLASS_A = new Set(['ListBuckets', 'PutBucket', 'ListObjects', 'PutObject', 'CopyObject', 'CompleteMultipartUpload',
  'CreateMultipartUpload', 'LifecycleStorageTierTransition', 'ListMultipartUploads', 'UploadPart', 'UploadPartCopy', 'ListParts',
  'PutBucketEncryption', 'PutBucketCors', 'PutBucketLifecycleConfiguration']);
export const R2_CLASS_B = new Set(['HeadBucket', 'HeadObject', 'GetObject', 'UsageSummary', 'GetBucketEncryption', 'GetBucketLocation',
  'GetBucketCors', 'GetBucketLifecycleConfiguration']);

// Quyền API token cần cho từng phần dữ liệu (để báo token thiếu quyền gì).
export const PERMISSIONS = {
  account: 'Account Settings: Read',
  scripts: 'Workers Scripts: Read',
  domains: 'Workers Scripts: Read',
  subdomain: 'Workers Scripts: Read',
  schedules: 'Workers Scripts: Read',
  durableObjects: 'Workers Scripts: Read',
  d1: 'D1: Read',
  kv: 'Workers KV Storage: Read',
  r2: 'Workers R2 Storage: Read',
  pages: 'Cloudflare Pages: Read',
  queues: 'Queues: Read',
  zones: 'Zone: Read',
  subscriptions: 'Billing: Read',
  graphql: 'Account Analytics: Read',
};
