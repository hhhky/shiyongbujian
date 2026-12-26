package com.hhhky.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;

import androidx.core.content.pm.PackageInfoCompat;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * 轻量热更新：下载混淆后的网页资源包到应用私有目录，下次冷启动由 Capacitor 本地服务器直接加载。
 *
 * 只更新网页层（HTML / JS / CSS），不涉及原生代码；原生能力变化仍需安装新 APK。
 * 状态保存在 SharedPreferences(jwkz_hot_updater)：
 *   native_code     写入状态时对应的 APK versionCode，APK 升级后旧热更包全部作废
 *   active_*        当前生效的热更包
 *   next_*          已下载、待下次冷启动生效的热更包
 *   prev_*          上一个热更包，用于新包启动失败的自动回滚
 *   pending         当前 active 是新激活、尚未收到 JS 就绪通知；下次启动时仍为 true 则回滚
 */
public final class HotUpdater {

    static final String PREFS = "jwkz_hot_updater";
    static final String CAP_PREFS = "CapWebViewSettings";
    static final String CAP_SERVER_PATH = "serverBasePath";
    private static final long MAX_DOWNLOAD_BYTES = 80L * 1024 * 1024;
    private static final long MAX_UNZIP_BYTES = 120L * 1024 * 1024;
    private static final int MAX_UNZIP_ENTRIES = 2000;

    private HotUpdater() {}

    static int currentVersionCode(Context ctx) {
        try {
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return (int) PackageInfoCompat.getLongVersionCode(info);
        } catch (Exception e) {
            return 0;
        }
    }

    private static boolean hasIndex(String dir) {
        if (dir == null || dir.isEmpty()) return false;
        return new File(dir, "index.html").isFile();
    }

    private static void clearCapPath(Context ctx) {
        SharedPreferences cap = ctx.getSharedPreferences(CAP_PREFS, Context.MODE_PRIVATE);
        cap.edit().putString(CAP_SERVER_PATH, "").apply();
    }

    /** 冷启动最早调用（super.onCreate 之前）：处理回滚 / 切换 next 包 / 设置 Capacitor 资源根目录 */
    public static synchronized void prepare(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        int code = currentVersionCode(ctx);
        int savedCode = sp.getInt("native_code", 0);
        File hotRoot = new File(ctx.getFilesDir(), "hot");
        if (savedCode != code) {
            // APK 升级或首次启用热更新：旧包可能与新原生不兼容，全部清理
            deleteRecursive(hotRoot);
            sp.edit().clear().putInt("native_code", code).apply();
            clearCapPath(ctx);
            return;
        }

        SharedPreferences.Editor ed = sp.edit();

        // 1) 上次激活的包没有收到 JS 就绪通知 → 自动回滚到上一个包（或内置包）
        if (sp.getBoolean("pending", false)) {
            String pendingVer = sp.getString("pending_version", "");
            String activeVer = sp.getString("active_version", "");
            if (!pendingVer.isEmpty() && pendingVer.equals(activeVer)) {
                deleteRecursive(new File(sp.getString("active_dir", "")));
                String prevV = sp.getString("prev_version", "");
                String prevD = sp.getString("prev_dir", "");
                ed.putBoolean("pending", false).putString("pending_version", "");
                if (!prevV.isEmpty() && hasIndex(prevD)) {
                    ed.putString("active_version", prevV).putString("active_dir", prevD);
                } else {
                    ed.remove("active_version").remove("active_dir");
                }
                ed.remove("prev_version").remove("prev_dir");
            } else {
                ed.putBoolean("pending", false).putString("pending_version", "");
            }
        }

        // 2) 有下载好的新包 → 本次冷启动切换到它
        String nextV = sp.getString("next_version", "");
        String nextD = sp.getString("next_dir", "");
        if (!nextV.isEmpty() && hasIndex(nextD)) {
            ed.putString("prev_version", sp.getString("active_version", ""))
                    .putString("prev_dir", sp.getString("active_dir", ""))
                    .putString("active_version", nextV)
                    .putString("active_dir", nextD)
                    .putBoolean("pending", true)
                    .putString("pending_version", nextV)
                    .remove("next_version").remove("next_dir");
        }
        ed.apply();

        // 3) 设置 Capacitor 本地服务器资源根目录
        String useV = sp.getString("active_version", "");
        String useD = sp.getString("active_dir", "");
        if (!useV.isEmpty() && hasIndex(useD)) {
            SharedPreferences cap = ctx.getSharedPreferences(CAP_PREFS, Context.MODE_PRIVATE);
            cap.edit().putString(CAP_SERVER_PATH, useD).apply();
        } else {
            clearCapPath(ctx);
        }

        cleanupOld(hotRoot, sp);
    }

    private static void cleanupOld(File hotRoot, SharedPreferences sp) {
        File[] list = hotRoot.listFiles();
        if (list == null) return;
        String keepA = sp.getString("active_dir", "");
        String keepP = sp.getString("prev_dir", "");
        String keepN = sp.getString("next_dir", "");
        for (File f : list) {
            String p = f.getAbsolutePath();
            if (p.equals(keepA) || p.equals(keepP) || p.equals(keepN)) continue;
            deleteRecursive(f);
        }
    }

    /** 页面 JS 成功初始化后调用，确认当前热更包可用 */
    public static synchronized void markReady(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (sp.getBoolean("pending", false)) {
            sp.edit().putBoolean("pending", false).putString("pending_version", "").apply();
        }
    }

    /** 当前生效的热更版本号；使用内置包时返回空字符串 */
    public static String currentVersion(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String v = sp.getString("active_version", "");
        return (v != null && hasIndex(sp.getString("active_dir", ""))) ? v : "";
    }

    /**
     * 在后台线程调用：依次尝试 urls（换行分隔），下载 zip → 校验 SHA-256 → 安全解压 → 记录为 next 包。
     * 返回空字符串表示成功，否则为错误码。
     */
    public static synchronized String stage(Context ctx, String urlsCsv, String version, String sha256) {
        if (version == null || !version.matches("^[0-9]+\\.[0-9]+\\.[0-9]+$")) return "bad_version";
        if (sha256 == null || !sha256.matches("^[0-9a-fA-F]{64}$")) return "bad_sha256";
        if (urlsCsv == null || urlsCsv.trim().isEmpty()) return "no_url";
        final String expect = sha256.toLowerCase(Locale.ROOT);

        File hotRoot = new File(ctx.getFilesDir(), "hot");
        if (!hotRoot.exists() && !hotRoot.mkdirs()) return "mkdir_failed";
        File tmpZip = new File(ctx.getCacheDir(), "hot-bundle-" + version + ".zip");

        boolean downloaded = false;
        String lastErr = "download_failed";
        for (String raw : urlsCsv.split("\\n")) {
            String url = raw == null ? "" : raw.trim();
            if (url.isEmpty() || !url.startsWith("https://")) continue;
            try {
                download(url, tmpZip);
                String got = sha256Hex(tmpZip);
                if (expect.equals(got)) {
                    downloaded = true;
                    break;
                }
                lastErr = "checksum_mismatch";
            } catch (Exception e) {
                lastErr = "download_failed";
            }
        }
        if (!downloaded) {
            deleteRecursive(tmpZip);
            return lastErr;
        }

        File tmpDir = new File(hotRoot, version + ".tmp");
        File target = new File(hotRoot, version);
        try {
            deleteRecursive(tmpDir);
            if (!tmpDir.mkdirs()) throw new IOException("mkdir_failed");
            unzip(tmpZip, tmpDir);
            if (!new File(tmpDir, "index.html").isFile()) throw new IOException("missing_index");
            deleteRecursive(target);
            if (!tmpDir.renameTo(target)) throw new IOException("rename_failed");
        } catch (Exception e) {
            deleteRecursive(tmpDir);
            deleteRecursive(tmpZip);
            return "unzip_failed";
        }
        deleteRecursive(tmpZip);

        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String oldNext = sp.getString("next_dir", "");
        if (!oldNext.isEmpty() && !oldNext.equals(target.getAbsolutePath())) {
            deleteRecursive(new File(oldNext));
        }
        sp.edit()
                .putInt("native_code", currentVersionCode(ctx))
                .putString("next_version", version)
                .putString("next_dir", target.getAbsolutePath())
                .apply();
        return "";
    }

    private static void download(String urlStr, File dst) throws IOException {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) JWKZUpdater");
            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) throw new IOException("http_" + code);
            long total = 0;
            try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(dst)) {
                byte[] buf = new byte[16 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    total += n;
                    if (total > MAX_DOWNLOAD_BYTES) throw new IOException("too_large");
                    out.write(buf, 0, n);
                }
                out.flush();
            }
            if (total <= 0) throw new IOException("empty");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String sha256Hex(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        byte[] digest = md.digest();
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return sb.toString();
    }

    private static void unzip(File zip, File dest) throws IOException {
        String destPath = dest.getCanonicalPath();
        long total = 0;
        int entries = 0;
        try (ZipInputStream zin = new ZipInputStream(new FileInputStream(zip), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            byte[] buf = new byte[16 * 1024];
            while ((entry = zin.getNextEntry()) != null) {
                entries++;
                if (entries > MAX_UNZIP_ENTRIES) throw new IOException("too_many_entries");
                String name = entry.getName();
                if (name.indexOf('\0') >= 0) throw new IOException("bad_entry");
                File out = new File(dest, name);
                String outPath = out.getCanonicalPath();
                if (!outPath.equals(destPath) && !outPath.startsWith(destPath + File.separator)) {
                    throw new IOException("zip_slip");
                }
                if (entry.isDirectory()) {
                    if (!out.exists() && !out.mkdirs()) throw new IOException("mkdir_failed");
                    continue;
                }
                File parent = out.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) throw new IOException("mkdir_failed");
                try (OutputStream os = new FileOutputStream(out)) {
                    int n;
                    while ((n = zin.read(buf)) > 0) {
                        total += n;
                        if (total > MAX_UNZIP_BYTES) throw new IOException("unzip_too_large");
                        os.write(buf, 0, n);
                    }
                }
                zin.closeEntry();
            }
        }
        if (entries == 0) throw new IOException("empty_zip");
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
