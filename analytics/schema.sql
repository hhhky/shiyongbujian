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

-- 每天每个部件的使用次数
CREATE TABLE IF NOT EXISTS widget_daily (
  date TEXT NOT NULL,
  widget TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, widget)
);

-- 每天「哪些设备用过哪个部件」：算部件渗透率
CREATE TABLE IF NOT EXISTS widget_devices (
  date TEXT NOT NULL,
  widget TEXT NOT NULL,
  device TEXT NOT NULL,
  PRIMARY KEY (date, widget, device)
);

-- 每天出现过的会话：同一设备多次上报只算一次打开
CREATE TABLE IF NOT EXISTS session_seen (
  date TEXT NOT NULL,
  session TEXT NOT NULL,
  device TEXT NOT NULL,
  PRIMARY KEY (date, session)
);

CREATE INDEX IF NOT EXISTS idx_dau_date ON dau (date);
CREATE INDEX IF NOT EXISTS idx_dau_device ON dau (device);
CREATE INDEX IF NOT EXISTS idx_widget_daily_date ON widget_daily (date);
CREATE INDEX IF NOT EXISTS idx_widget_devices_date ON widget_devices (date);
CREATE INDEX IF NOT EXISTS idx_session_seen_date ON session_seen (date);
CREATE INDEX IF NOT EXISTS idx_devices_first_date ON devices (first_date);
