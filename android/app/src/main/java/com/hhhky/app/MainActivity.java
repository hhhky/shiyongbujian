package com.hhhky.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Base64;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.capacitorjs.plugins.localnotifications.LocalNotificationsPlugin;
import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 系统栏（状态栏 / 导航栏）沉浸式适配。
 *
 * 页面自身用 --sat / --sab 预留安全区，因此这里把系统栏做成透明并让内容绘制到系统栏下方：
 * 系统栏区域显示的就是页面自己的背景，不会出现“系统栏一条底色、页面另一种底色”的割裂。
 * 原生只负责两件事：
 *   1. edge-to-edge + 系统栏透明（鸿蒙、Android 14 及以下统一生效）；
 *   2. 按 App 当前主题切换系统栏图标/文字的黑白，并兜底填充系统栏区域底色。
 *
 * 能力通过 AndroidSystemBars 暴露给 JS；Web 端取不到该对象时自动降级，不影响原有逻辑。
 */
public class MainActivity extends BridgeActivity {

    /** 返回键处理是否正在等页面回话，用于吞掉连续快按 */
    private boolean backPending = false;

    /** 课表 WebView 导入：返回解析结果后回调页面 */
    private ActivityResultLauncher<Intent> courseImportLauncher;

    /** 导出的 PDF 等文件：等待系统保存位置选择结果 */
    private ActivityResultLauncher<Intent> saveDocLauncher;
    private byte[] pendingSaveBytes;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 热更新：在 super.onCreate 之前决定本次加载内置包还是已下载的热更包
        HotUpdater.prepare(getApplicationContext());
        // 本地通知插件直接注册：CI 构建会用空数组覆盖 capacitor.plugins.json，不依赖那个清单
        registerPlugin(LocalNotificationsPlugin.class);
        super.onCreate(savedInstanceState);
        // 正式包关闭 WebView 远程调试，防止通过 adb / Chrome DevTools 附加查看页面代码与接口
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) == 0) {
            WebView.setWebContentsDebuggingEnabled(false);
        }
        saveDocLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    byte[] data = pendingSaveBytes;
                    pendingSaveBytes = null;
                    if (result.getResultCode() == RESULT_OK && result.getData() != null && result.getData().getData() != null && data != null) {
                        try (OutputStream os = getContentResolver().openOutputStream(result.getData().getData())) {
                            if (os != null) {
                                os.write(data);
                                os.flush();
                            }
                            callJs("window.onFileSaved && window.onFileSaved(true, '')");
                        } catch (Exception e) {
                            callJs("window.onFileSaved && window.onFileSaved(false, '保存失败')");
                        }
                    } else {
                        callJs("window.onFileSaved && window.onFileSaved(false, '')");
                    }
                });
        courseImportLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (result.getResultCode() == RESULT_OK && result.getData() != null) {
                        String json = result.getData().getStringExtra("courses");
                        if (json != null) {
                            callJs("window.onCourseImportResult && window.onCourseImportResult("
                                    + JSONObject.quote(json) + ")");
                        }
                    }
                });
        applyEdgeToEdge();
        bindWebViewBridge();
        bindBackHandler();
    }

    /**
     * 系统返回键交给页面自己的路由栈判断：
     * 页面有上一级就返回上一级（留在 App 内），只有停在首页时才真正退出。
     * 返回事件在鸿蒙与 Android 上同样走 OnBackPressedDispatcher，无需分别适配。
     */
    private void bindBackHandler() {
        OnBackPressedCallback callback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (backPending) return;
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    return;
                }
                backPending = true;
                webView.evaluateJavascript(
                    "(function(){try{return (typeof handleAndroidBack==='function'&&handleAndroidBack())?'1':'0'}catch(e){return '0'}})()",
                    value -> {
                        backPending = false;
                        // "1" = 页面已返回上一级；"0" = 已在首页，交给系统默认行为退出
                        boolean handled = value != null && value.contains("1");
                        if (!handled) {
                            setEnabled(false);
                            getOnBackPressedDispatcher().onBackPressed();
                        }
                    });
            }
        };
        getOnBackPressedDispatcher().addCallback(this, callback);
    }

    @SuppressWarnings("deprecation")
    private void applyEdgeToEdge() {
        Window window = getWindow();
        // 内容延伸到系统栏下方；Capacitor 的 SystemBars 会据此注入真实安全区尺寸
        WindowCompat.setDecorFitsSystemWindows(window, false);

        // 系统栏透明：颜色交由页面自己绘制，避免固定底色与页面主题不一致
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.setNavigationBarDividerColor(Color.TRANSPARENT);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // 关闭系统给手势条自动加的半透明遮罩，否则深色页面底部会多出一条灰带
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams attrs = window.getAttributes();
            attrs.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(attrs);
        }
    }

    private void bindWebViewBridge() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        WebView webView = getBridge().getWebView();
        webView.addJavascriptInterface(new SystemBarsBridge(), "AndroidSystemBars");
        webView.addJavascriptInterface(new UpdateBridge(), "AndroidUpdate");
        webView.addJavascriptInterface(new HapticBridge(), "AndroidHaptic");
        webView.addJavascriptInterface(new CourseImportBridge(), "AndroidCourseImport");
        webView.addJavascriptInterface(new FileBridge(), "AndroidFile");
        webView.addJavascriptInterface(new HotUpdaterBridge(), "AndroidUpdater");
    }

    /** 在页面里执行一段 JS（主线程），用于把下载进度/结果回传 */
    private void callJs(final String script) {
        runOnUiThread(() -> {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().evaluateJavascript(script, null);
            }
        });
    }

    /** 供 Web 端调用：同步系统栏图标黑白 + 系统栏区域底色 */
    private void applyBarTheme(final boolean lightBackground, final String backgroundColor) {
        runOnUiThread(() -> {
            Window window = getWindow();
            View decor = window.getDecorView();

            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decor);
            if (controller != null) {
                // lightBackground=true 表示浅色背景，需要深色图标（反之亦然）
                controller.setAppearanceLightStatusBars(lightBackground);
                controller.setAppearanceLightNavigationBars(lightBackground);
            }

            // 旧版 WebView 由 Capacitor 给 DecorView 加 padding 避开系统栏，
            // 系统栏区域显示的就是 DecorView 底色，这里同步成页面当前主题色。
            if (backgroundColor != null && !backgroundColor.isEmpty()) {
                try {
                    decor.setBackgroundColor(Color.parseColor(backgroundColor));
                } catch (IllegalArgumentException ignored) {
                    // 颜色格式无法解析时保持系统默认，不影响页面使用
                }
            }
        });
    }

    private class SystemBarsBridge {

        @JavascriptInterface
        public void setBarTheme(final boolean lightBackground, final String backgroundColor) {
            applyBarTheme(lightBackground, backgroundColor);
        }
    }

    /**
     * 触感反馈：走系统 HapticFeedback，而不是直接驱动马达。
     *
     * 好处是跟随用户「触摸反馈」开关与机型调校，原生按键音效的质感比 navigator.vibrate
     * 的整段震动更短、更干净；页面侧只需调用 tap() / confirm()。
     */
    private class HapticBridge {

        @JavascriptInterface
        public void tap() {
            performHaptic(HapticFeedbackConstants.VIRTUAL_KEY);
        }

        @JavascriptInterface
        public void confirm() {
            // Android 11+ 有专门的确认反馈；旧版本退化为长按反馈
            int effect = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                    ? HapticFeedbackConstants.CONFIRM
                    : HapticFeedbackConstants.LONG_PRESS;
            performHaptic(effect);
        }

        private void performHaptic(final int effect) {
            runOnUiThread(() -> {
                View decor = getWindow().getDecorView();
                decor.performHapticFeedback(effect, HapticFeedbackConstants.FLAG_IGNORE_VIEW_SETTING);
            });
        }
    }

    /**
     * 课表导入：打开内嵌 WebView 浏览器，用户登录教务系统后由页面钩子解析课程。
     * 账号密码只在 WebView 内使用，不经过这个桥接对象。
     */
    private class CourseImportBridge {

        @JavascriptInterface
        public void open(final String url) {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(MainActivity.this, CourseWebViewActivity.class);
                    if (url != null && !url.isEmpty()) intent.putExtra("url", url);
                    courseImportLauncher.launch(intent);
                } catch (Exception ignored) {
                    // 启动失败时静默处理，页面侧会保留“仅在 App 内可用”的提示
                }
            });
        }
    }

    /**
     * 导出文件保存：页面把 PDF 等数据以 base64 传进来，弹出系统「保存到」选择器，
     * 用户选好位置后写入并回调 window.onFileSaved(ok, msg)。
     */
    private class FileBridge {

        @JavascriptInterface
        public void saveBase64(final String fileName, final String base64, final String mime) {
            if (base64 == null || base64.isEmpty()) return;
            runOnUiThread(() -> {
                try {
                    pendingSaveBytes = Base64.decode(base64, Base64.DEFAULT);
                    String name = (fileName == null || fileName.isEmpty()) ? "export.pdf" : fileName;
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType(mime == null || mime.isEmpty() ? "application/pdf" : mime);
                    intent.putExtra(Intent.EXTRA_TITLE, name);
                    saveDocLauncher.launch(intent);
                } catch (Exception e) {
                    callJs("window.onFileSaved && window.onFileSaved(false, '保存失败')");
                }
            });
        }

        /** 分享图片等文件：写入缓存后通过系统分享面板发送给其他应用 */
        @JavascriptInterface
        public void shareBase64(final String fileName, final String base64, final String mime) {
            if (base64 == null || base64.isEmpty()) return;
            runOnUiThread(() -> {
                try {
                    byte[] data = Base64.decode(base64, Base64.DEFAULT);
                    File dir = new File(getCacheDir(), "share");
                    if (!dir.exists() && !dir.mkdirs()) throw new Exception("无法创建分享目录");
                    String name = (fileName == null || fileName.isEmpty()) ? "share.png"
                            : fileName.replaceAll("[^A-Za-z0-9._-]", "_");
                    File out = new File(dir, name);
                    try (FileOutputStream os = new FileOutputStream(out)) {
                        os.write(data);
                        os.flush();
                    }
                    Uri uri = FileProvider.getUriForFile(MainActivity.this,
                            getPackageName() + ".fileprovider", out);
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType(mime == null || mime.isEmpty() ? "image/png" : mime);
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(Intent.createChooser(send, "分享海报"));
                } catch (Exception e) {
                    callJs("window.onFileSaved && window.onFileSaved(false, '分享失败')");
                }
            });
        }
    }

    /**
     * 网页层热更新桥：通知就绪、读取当前版本、后台下载并校验新资源包。
     * 实际下载/解压/回滚逻辑在 HotUpdater，这里只负责线程切换与结果回传。
     */
    private class HotUpdaterBridge {

        @JavascriptInterface
        public void notifyReady() {
            HotUpdater.markReady(getApplicationContext());
        }

        @JavascriptInterface
        public String getCurrentVersion() {
            return HotUpdater.currentVersion(getApplicationContext());
        }

        @JavascriptInterface
        public int getNativeVersionCode() {
            return HotUpdater.currentVersionCode(getApplicationContext());
        }

        @JavascriptInterface
        public void downloadAndStage(final String urlsCsv, final String version, final String sha256) {
            new Thread(() -> {
                String err;
                try {
                    err = HotUpdater.stage(getApplicationContext(), urlsCsv, version, sha256);
                } catch (Exception e) {
                    err = "stage_error";
                }
                callJs("window.onHotUpdateStatus && window.onHotUpdateStatus("
                        + (err.isEmpty() ? "true" : "false")
                        + ", " + JSONObject.quote(version == null ? "" : version)
                        + ", " + JSONObject.quote(err) + ")");
            }).start();
        }
    }

    /**
     * App 内更新：下载新版本 APK，再拉起系统安装界面。
     *
     * Android 不允许第三方应用静默安装，所以这里只负责「省掉手动找包、下载、点击」，
     * 最后一步的「安装」按钮仍由系统安装程序提供，用户确认一次即可。
     * 进度与结果通过 window.onUpdateProgress / onUpdateError / onUpdateInstalling 回传页面。
     */
    private class UpdateBridge {

        /** 是否正在下载，防止连点重复下载 */
        private boolean downloading = false;

        /**
         * @param strict 还有备用线路时传 true：主线路太慢会主动放弃，让页面换线路重试
         */
        @JavascriptInterface
        public void downloadAndInstall(final String url, final String fileName, final boolean strict) {
            if (url == null || url.isEmpty() || downloading) return;

            // Android 8+ 需要「安装未知应用」授权，没有就先把用户送到授权页
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                runOnUiThread(() -> {
                    try {
                        Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + getPackageName()));
                        startActivity(intent);
                        callJs("window.onUpdateError && window.onUpdateError('needPermission')");
                    } catch (Exception e) {
                        callJs("window.onUpdateError && window.onUpdateError('无法打开安装权限设置')");
                    }
                });
                return;
            }

            downloading = true;
            new Thread(() -> {
                try {
                    File apk = downloadApk(url, fileName, strict);
                    callJs("window.onUpdateProgress && window.onUpdateProgress(100)");
                    installApk(apk);
                } catch (Exception e) {
                    downloading = false;
                    String msg = e.getMessage() == null ? "下载失败" : e.getMessage().replace("'", " ");
                    callJs("window.onUpdateError && window.onUpdateError('" + msg + "')");
                }
            }).start();
        }

        private File downloadApk(String url, String fileName, boolean strict) throws Exception {
            File dir = new File(getCacheDir(), "updates");
            if (!dir.exists() && !dir.mkdirs()) throw new Exception("无法创建下载目录");
            String name = (fileName == null || fileName.isEmpty()) ? "update.apk"
                    : fileName.replaceAll("[^A-Za-z0-9._-]", "_");
            File target = new File(dir, name);
            File part = new File(dir, name + ".part");

            HttpURLConnection conn = null;
            String current = url;
            try {
                // GitHub Releases 会 302 到对象存储，手动跟随跳转，避免被自动重定向策略坑到
                for (int hop = 0; hop < 5; hop++) {
                    conn = (HttpURLConnection) new URL(current).openConnection();
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestProperty("User-Agent", "shiyongbujian-app");
                    // APK 本身已压缩，要求不额外编码，省掉一次解压开销
                    conn.setRequestProperty("Accept-Encoding", "identity");
                    int code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String next = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (next == null) throw new Exception("下载地址跳转失败");
                        current = next;
                        continue;
                    }
                    if (code != 200) throw new Exception("下载失败（HTTP " + code + "）");
                    break;
                }
                if (conn == null) throw new Exception("下载地址跳转失败");

                long total = conn.getContentLength(); // 服务端给了长度才显示真实进度
                long done = 0;
                long startedAt = System.currentTimeMillis();
                int lastPct = -1;
                byte[] buf = new byte[65536];
                try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        done += n;

                        // 还有备用线路时，只有慢到不可用才放弃：
                        // 阈值定太高会把几十 KB/s、其实能跑完的线路误判掉，反而换到更慢的源
                        if (strict) {
                            long elapsed = System.currentTimeMillis() - startedAt;
                            if (elapsed > 8000 && done * 1000 / elapsed < 40960) {
                                throw new Exception("线路太慢");
                            }
                        }

                        if (total > 0) {
                            int pct = (int) (done * 100 / total);
                            if (pct != lastPct && pct % 2 == 0) {
                                lastPct = pct;
                                callJs("window.onUpdateProgress && window.onUpdateProgress(" + pct + ")");
                            }
                        }
                    }
                }

                if (part.length() <= 0) throw new Exception("下载内容为空");
                if (target.exists() && !target.delete()) throw new Exception("无法覆盖旧安装包");
                if (!part.renameTo(target)) throw new Exception("安装包保存失败");
                return target;
            } finally {
                if (conn != null) conn.disconnect();
                downloading = false;
            }
        }

        private void installApk(File apk) {
            runOnUiThread(() -> {
                try {
                    // 走 Capacitor 自带的 FileProvider，把私有目录里的 APK 权限授予安装程序
                    Uri uri = FileProvider.getUriForFile(MainActivity.this,
                            getPackageName() + ".fileprovider", apk);
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    intent.setDataAndType(uri, "application/vnd.android.package-archive");
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                    callJs("window.onUpdateInstalling && window.onUpdateInstalling()");
                } catch (Exception e) {
                    callJs("window.onUpdateError && window.onUpdateError('无法启动安装程序')");
                }
            });
        }
    }
}
