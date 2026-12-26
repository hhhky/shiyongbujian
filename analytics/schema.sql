-- 使用统计表结构（在 Cloudflare D1 控制台执行一次，可重复执行）
-- 只存匿名计数，不存任何内容、账号或位置

-- 每台设备每天一行：当日使用人数去重 + 留存计算
CREATE TABLE IF NOT EXISTS dau (
  date TEXT NOT NULL,
  device TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  version TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (date, device)
);

-- 设备首次出现：累计设备数、新增设备
CREATE TABLE IF NOT EXISTS devices (
  device TEXT PRIMARY KEY,
  first_date TEXT NOT NULL,
  first_version TEXT NOT NULL DEFAULT '',
  last_date TEXT NOT NULL
);

-- 每天「哪些设备用过哪个部件」及点击次数：算部件渗透率与使用次数
CREATE TABLE IF NOT EXISTS widget_devices (
  date TEXT NOT NULL,
  widget TEXT NOT NULL,
  device TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, widget, device)
);

-- 测试设备：本地预览、截图等自测设备，不计入任何统计
CREATE TABLE IF NOT EXISTS test_devices (
  device TEXT PRIMARY KEY,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- 每天出现过的会话：同一设备多次上报只算一次打开
CREATE TABLE IF NOT EXISTS session_seen (
  date TEXT NOT NULL,
  session TEXT NOT NULL,
  device TEXT NOT NULL,
  PRIMARY KEY (date, session)
);

-- 每次打开软件（会话）的第一条上报：进入时间、设备、版本
CREATE TABLE IF NOT EXISTS app_opens (
  session TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  device TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_opens_at ON app_opens (at);

CREATE INDEX IF NOT EXISTS idx_dau_date ON dau (date);
CREATE INDEX IF NOT EXISTS idx_dau_device ON dau (device);
CREATE INDEX IF NOT EXISTS idx_widget_devices_date ON widget_devices (date);
CREATE INDEX IF NOT EXISTS idx_session_seen_date ON session_seen (date);
CREATE INDEX IF NOT EXISTS idx_devices_first_date ON devices (first_date);

-- 自习室：只存房间码、匿名设备 ID、昵称、专注状态与今日专注秒数
CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_active INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS room_members (
  room TEXT NOT NULL,
  device TEXT NOT NULL,
  nickname TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '',
  signature TEXT NOT NULL DEFAULT '',
  goal TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'idle',
  focus_sec INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (room, device)
);

CREATE INDEX IF NOT EXISTS idx_rooms_owner ON rooms (owner);
CREATE INDEX IF NOT EXISTS idx_rooms_last_active ON rooms (last_active);
CREATE INDEX IF NOT EXISTS idx_room_members_last_seen ON room_members (last_seen);

-- 每台设备每天建房间次数：防止反复建房间刷接口
CREATE TABLE IF NOT EXISTS room_create_daily (
  device TEXT NOT NULL,
  date TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (device, date)
);

-- 账号：邮箱只存加盐哈希与脱敏展示串，不存明文；密码为 PBKDF2-SHA256 加盐哈希
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email_hash TEXT NOT NULL UNIQUE,
  email_mask TEXT NOT NULL DEFAULT '',
  nickname TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '🐼',
  signature TEXT NOT NULL DEFAULT '',
  goal TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 登录失败计数：同一邮箱 15 分钟内最多失败 10 次
CREATE TABLE IF NOT EXISTS auth_login_fail (
  email_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);

-- 登录会话：只存 token 的哈希
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions (expires_at);

-- 热更新清单：App 启动后向 Worker 查询最新网页资源包（只更新网页层，不改原生）
CREATE TABLE IF NOT EXISTS hot_updates (
  platform TEXT NOT NULL DEFAULT 'android',
  version TEXT NOT NULL,
  urls TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  min_native_code INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (platform, version)
);
