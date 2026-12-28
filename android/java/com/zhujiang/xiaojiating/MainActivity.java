package com.zhujiang.xiaojiating;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentProviderOperation;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.ContactsContract;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashSet;

/**
 * WebView 壳：加载 assets/www 下的小家庭整合应用（主页 + 模块）。
 * 主页与各模块页同在 file:///android_asset 域内，localStorage 天然共享，
 * 统一配置（NAS 地址/城市）在主页设置一次即可。
 *
 * 热更新：fpk 打包时把最新 APK 与 version.json 一起发布到 NAS，本应用启动后
 * 原生拉取 {NAS}/version.json 比对 versionCode，有新版则弹窗提示，确认后
 * 下载 APK 到应用私有目录并调起系统安装器（无需重新安装整套应用之外的任何工具）。
 */
public class MainActivity extends Activity {

    /** 出厂默认数据中心地址（与 js/host.js DEFAULT_SERVER 保持一致） */
    private static final String DEFAULT_SERVER = "http://192.168.1.83:8090";

    private WebView webView;
    private boolean updateChecked = false; // 每次进程启动只检查一次
    private String pendingInstall = null;  // 已下载待安装的 APK；授权「安装未知应用」后回来自动续装

    /** 相册/文件选择请求码（WebChromeClient.onShowFileChooser 的配套 onActivityResult） */
    private static final int FILE_CHOOSER_REQUEST = 1101;

    /** 进行中的文件选择回调：onShowFileChooser 登记，onActivityResult 消费后置 null */
    private ValueCallback<Uri[]> fileUploadCallback;

    /**
     * 系统深浅色切换监听（req9.1）：ACTION_CONFIGURATION_CHANGED 只能运行时注册（manifest 静态注册收不到），
     * 收到后全量刷新全部小组件，组件即时跟随系统深浅色换背景/文字。
     * 进程不在运行时收不到广播，组件保持旧配色，等下次打开应用（任何一次 refreshAllWidgets 触发）时按新主题重绘。
     */
    private final BroadcastReceiver themeReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (Intent.ACTION_CONFIGURATION_CHANGED.equals(intent.getAction())) refreshAllWidgets();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = new WebView(this);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // localStorage 必须开启，否则数据无法保存
        webView.addJavascriptInterface(new NativeBridge(), "AndroidBridge");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                if (updateChecked) return;
                updateChecked = true;
                // 应用打开即刷新小组件日期（XJWidget 由主页 JS 提供，未就绪时短路跳过）
                view.evaluateJavascript("window.XJWidget && XJWidget.push()", null);
                // 读用户配置的 NAS 地址（evaluateJavascript 返回 JSON 字面量，见 resolveServer）
                view.evaluateJavascript("localStorage.getItem('xj_server')",
                        v -> checkUpdate(resolveServer(v)));
            }
        });
        // 深链路由：小组件点击带 open/arg extra → 直接打开对应模块页，否则维持主页
        routeIntent(getIntent());

        // 关键：Android 5.0+ 的 WebView 中 <input type=file> 必须由实现了 onShowFileChooser
        // 的 WebChromeClient 接管，否则模块内「拍照/从相册选择」点击无任何反应（族谱头像/
        // 家当照片/健康报告同此根因）。
        webView.setWebChromeClient(new FileChooserChromeClient());

        // 注册系统深浅色监听：RECEIVER_NOT_EXPORTED 需 API 33+（低版本两参重载即可，系统广播不受导出限制）
        IntentFilter themeFilter = new IntentFilter(Intent.ACTION_CONFIGURATION_CHANGED);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(themeReceiver, themeFilter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(themeReceiver, themeFilter);
        }
    }

    /** 全量刷新桌面全部小组件（与 saveWidgetData 的清单保持一致；个别失败不影响其余） */
    private void refreshAllWidgets() {
        Class<?>[] widgets = widgetClasses();
        for (Class<?> w : widgets) {
            try {
                w.getMethod("pushUpdate", Context.class).invoke(null, this);
            } catch (Exception e) {
                // 单个组件刷新失败（无实例/反射异常）时跳过，其余组件继续刷新
            }
        }
    }

    /** 全部小组件 receiver 清单（saveWidgetData 与深浅色刷新共用） */
    private static Class<?>[] widgetClasses() {
        return new Class<?>[]{XjtWidgetProvider.class, XjtListWidgetProvider.class,
                XjtQuadWidgetProvider.class, XjtQuadList0WidgetProvider.class,
                XjtQuadList1WidgetProvider.class, XjtQuadList2WidgetProvider.class,
                XjtQuadList3WidgetProvider.class, XjtTodayWidgetProvider.class,
                XjtDueWidgetProvider.class, XjtBelDueWidgetProvider.class,
                XjtBelQuickWidgetProvider.class, XjtTodoWidgetProvider.class};
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        unregisterReceiver(themeReceiver); // 与 onCreate 的注册配对，避免 Activity 重建后泄漏
    }

    /**
     * 桌面小组件深链路由：extra open=模块目录名（memo-todo 等）、arg=查询串（无 ?）。
     * 有 open → 加载模块页（如 file:///android_asset/www/modules/memo-todo/index.html?tab=quad）；
     * 无 open（桌面图标正常启动）→ 维持现状加载主页 index.html。
     */
    private void routeIntent(Intent intent) {
        String open = intent == null ? null : intent.getStringExtra("open");
        if (open == null || open.isEmpty()) {
            webView.loadUrl("file:///android_asset/www/index.html");
            return;
        }
        String arg = intent.getStringExtra("arg");
        webView.loadUrl("file:///android_asset/www/modules/" + open + "/index.html"
                + (arg == null || arg.isEmpty() ? "" : "?" + arg));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent); // singleTask 复用实例，同步 getIntent 供后续读取
        routeIntent(intent); // 小组件点击复用已打开实例，路由到目标模块页
    }

    /**
     * 相册/文件选择：把模块 JS 侧 input[type=file].click() 转发到系统选择器
     * （ACTION_GET_CONTENT，仅图片），结果经 onActivityResult 回传给 WebView。
     * 不实现 onShowFileChooser 时旧版 WebView 直接吞掉点击，这正是模块内
     * 「从相册选择」无反应的根因。
     */
    private class FileChooserChromeClient extends WebChromeClient {

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            // 上一次选择未结束又来新请求：先释放旧回调（必须回传一次，否则 WebView 拒绝后续弹窗）
            if (fileUploadCallback != null) {
                fileUploadCallback.onReceiveValue(null);
                fileUploadCallback = null;
            }
            fileUploadCallback = callback;
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("image/*"); // 模块内均为头像/照片场景
            if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true); // 家当/生活相册支持多选
            }
            try {
                startActivityForResult(Intent.createChooser(intent, "选择图片"), FILE_CHOOSER_REQUEST);
            } catch (Exception e) {
                // 设备无可用相册/文件应用：立即回传 null，让页面恢复可再次唤起
                fileUploadCallback = null;
                callback.onReceiveValue(null);
                return false;
            }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQUEST && fileUploadCallback != null) {
            ValueCallback<Uri[]> cb = fileUploadCallback;
            fileUploadCallback = null;
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null) { // 多选
                    int n = clip.getItemCount();
                    results = new Uri[n];
                    for (int i = 0; i < n; i++) results[i] = clip.getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            cb.onReceiveValue(results);
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        // 模块页（modules/...）按物理返回键回到主页；主页再按则退出
        if (webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    /**
     * 解析 evaluateJavascript 的返回值：
     * "null" = 从未配置过 → 用出厂默认；"" = 显式清空（本机模式）→ 返回 null 不检查更新。
     */
    private String resolveServer(String raw) {
        if (raw == null) return DEFAULT_SERVER;
        String s = raw.trim();
        if ("null".equals(s)) return DEFAULT_SERVER;
        if (s.length() >= 2 && s.startsWith("\"") && s.endsWith("\"")) {
            s = s.substring(1, s.length() - 1);
        }
        s = s.trim().replaceAll("/+$", "");
        return s.isEmpty() ? null : s;
    }

    /** 后台拉取 version.json，比对版本号；有新版且未被用户跳过则弹窗询问 */
    private void checkUpdate(final String base) {
        if (base == null || base.isEmpty()) return;
        new Thread(() -> {
            try {
                JSONObject j = new JSONObject(httpGet(base + "/version.json"));
                int code = j.optInt("versionCode", 0);
                String name = j.optString("versionName", "");
                String apkUrl = j.optString("apkUrl", "");
                String whatsnew = j.optString("whatsnew", "").trim();
                if (code <= 0 || apkUrl.isEmpty() || name.isEmpty()) return;
                PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
                if (code <= pi.versionCode) return; // 已是最新
                if (code <= getSharedPreferences("ota", MODE_PRIVATE).getInt("skip", 0)) return; // 用户跳过过
                final String cur = pi.versionName;
                runOnUiThread(() -> {
                    AlertDialog.Builder b = new AlertDialog.Builder(MainActivity.this)
                            .setTitle("发现新版本 " + name)
                            .setPositiveButton("立即更新", (d, w) -> downloadApk(base + "/" + apkUrl, code))
                            .setNegativeButton("下次再说", (d, w) ->
                                    getSharedPreferences("ota", MODE_PRIVATE)
                                            .edit().putInt("skip", code).apply());
                    if (whatsnew.isEmpty()) {
                        b.setMessage("当前版本 v" + cur + "，更新包将从家庭 NAS 直接下载。\n现在更新吗？");
                    } else {
                        // 展示版本差异更新内容（fpk/whatsnew.txt 随 version.json 发布）
                        int dp = (int) (getResources().getDisplayMetrics().density + 0.5f);
                        TextView tv = new TextView(MainActivity.this);
                        tv.setText("当前 v" + cur + " → 新版 v" + name + "\n\n" + whatsnew);
                        tv.setTextSize(14);
                        tv.setLineSpacing(0, 1.25f);
                        tv.setPadding(6 * dp, 2 * dp, 6 * dp, 1 * dp);
                        ScrollView sv = new ScrollView(MainActivity.this);
                        sv.addView(tv);
                        b.setView(sv);
                    }
                    b.show();
                });
            } catch (Exception e) {
                // 静默：无网络 / NAS 未就绪 / 无新版，不打扰正常使用
            }
        }).start();
    }

    /** 下载 APK 到外部私有目录 apk/update.apk，期间用进度弹窗展示百分比 */
    private void downloadApk(final String url, final int code) {
        File ext = getExternalFilesDir(null);
        final File dir = new File(ext != null ? ext : getFilesDir(), "apk");
        if (!dir.exists()) dir.mkdirs();
        final AlertDialog pd = new AlertDialog.Builder(this)
                .setTitle("正在下载更新").setMessage("0%").setCancelable(false).create();
        pd.show();
        new Thread(() -> {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(20000);
                if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
                int total = c.getContentLength();
                InputStream in = c.getInputStream();
                File out = new File(dir, "update.apk");
                FileOutputStream fo = new FileOutputStream(out);
                byte[] buf = new byte[16384];
                long done = 0;
                int lastPct = -1, n;
                while ((n = in.read(buf)) > 0) {
                    fo.write(buf, 0, n);
                    done += n;
                    if (total > 0) {
                        final int pct = (int) (done * 100 / total);
                        if (pct != lastPct) {
                            lastPct = pct;
                            runOnUiThread(() -> pd.setMessage(pct + "%"));
                        }
                    }
                }
                fo.close();
                in.close();
                runOnUiThread(() -> {
                    pd.dismiss();
                    toast("下载完成，准备安装");
                    tryInstall(out, false);
                });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    pd.dismiss();
                    toast("下载失败：" + e.getMessage());
                });
            }
        }).start();
    }

    /** 调起系统安装器；Android 8+ 未授权「安装未知应用」时先跳系统授权页 */
    private void tryInstall(File f, boolean fromResume) {
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            if (fromResume) { // 从授权页返回仍未授权：不再循环，提示后放弃
                toast("未授权安装应用，本次更新已取消");
                return;
            }
            pendingInstall = f.getAbsolutePath();
            toast("请在接下来的页面允许「小家庭」安装应用");
            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName())));
            return;
        }
        Uri uri = Uri.parse("content://com.zhujiang.xiaojiating.fileprovider/apk/"
                + Uri.encode(f.getName()));
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivity(i);
        } catch (Exception e) {
            toast("无法启动安装：" + e.getMessage());
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pendingInstall == null) return;
        File f = new File(pendingInstall);
        pendingInstall = null;
        if (f.exists()) tryInstall(f, true); // 授权成功回来 → 直接续装
    }

    private void toast(String msg) {
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
    }

    private String httpGet(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(5000);
        c.setReadTimeout(5000);
        if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
        BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = r.readLine()) != null) sb.append(line).append('\n'); // 保留换行（whatsnew 多行文本）
        r.close();
        return sb.toString();
    }

    /**
     * JS 调用的原生桥：把备份 JSON 写入应用私有目录下的 bak/ 文件夹。
     * （APK 安装目录本身只读，可写区域为应用数据目录 files/）
     */
    public class NativeBridge {

        @JavascriptInterface
        public String saveBackup(String json, String fileName) {
            try {
                File dir = new File(getFilesDir(), "bak");
                if (!dir.exists()) {
                    dir.mkdirs();
                }
                File out = new File(dir, fileName);
                FileOutputStream fos = new FileOutputStream(out);
                fos.write(json.getBytes("UTF-8"));
                fos.close();
                return out.getAbsolutePath();
            } catch (IOException e) {
                return "备份失败：" + e.getMessage();
            }
        }

        /** 保存二进制文件（如 PDF、图片），内容为 Base64 编码 */
        @JavascriptInterface
        public String saveBackupBase64(String base64, String fileName) {
            try {
                File dir = new File(getFilesDir(), "bak");
                if (!dir.exists()) {
                    dir.mkdirs();
                }
                File out = new File(dir, fileName);
                byte[] bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                FileOutputStream fos = new FileOutputStream(out);
                fos.write(bytes);
                fos.close();
                return out.getAbsolutePath();
            } catch (Exception e) {
                return "保存失败：" + e.getMessage();
            }
        }

        /** 主页写入小组件数据（files/widget_data.json）并立即刷新桌面全部实例（12 个 Provider） */
        @JavascriptInterface
        public String saveWidgetData(String json) {
            try {
                FileOutputStream fos = openFileOutput("widget_data.json", MODE_PRIVATE);
                fos.write(json.getBytes("UTF-8"));
                fos.close();
                // 全部小组件逐一刷新（新增组件记得加进 widgetClasses 清单）
                Class<?>[] widgets = widgetClasses();
                for (Class<?> w : widgets) {
                    w.getMethod("pushUpdate", Context.class).invoke(null, MainActivity.this);
                }
                return "ok";
            } catch (Exception e) {
                return "widget保存失败：" + e.getMessage();
            }
        }

        /**
         * JS 调用（通讯录模块）：读取系统通讯录，返回 JSON 数组字符串 [{name, phone}]。
         * 未授权 READ_CONTACTS 时弹出系统权限申请并返回 "need-permission"（JS 端稍后重试）；
         * 按号码去重（去掉空格/横线后相同视为同号，保留首个），上限 2000 条。
         */
        @JavascriptInterface
        public String contactsRead() {
            if (checkSelfPermission(android.Manifest.permission.READ_CONTACTS)
                    != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{android.Manifest.permission.READ_CONTACTS}, 3001);
                return "need-permission";
            }
            try {
                org.json.JSONArray arr = new org.json.JSONArray();
                HashSet<String> seen = new HashSet<>();
                android.database.Cursor c = getContentResolver().query(
                        ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                        new String[]{
                                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                                ContactsContract.CommonDataKinds.Phone.NUMBER},
                        null, null,
                        ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC");
                if (c != null) {
                    try {
                        while (c.moveToNext() && arr.length() < 2000) {
                            String name = c.getString(0);
                            String phone = c.getString(1);
                            if (phone == null) continue;
                            phone = phone.trim();
                            if (phone.isEmpty()) continue;
                            String key = phone.replace(" ", "").replace("-", "");
                            if (!seen.add(key)) continue; // 同号去重，保留首个
                            JSONObject o = new JSONObject();
                            o.put("name", name == null ? "" : name);
                            o.put("phone", phone);
                            arr.put(o);
                        }
                    } finally {
                        c.close();
                    }
                }
                return arr.toString();
            } catch (Exception e) {
                return "err:" + e.getMessage();
            }
        }

        /**
         * JS 调用（通讯录模块）：向系统通讯录写入一条联系人（姓名 + 手机号码）。
         * 未授权 WRITE_CONTACTS 时弹出系统权限申请并返回 "need-permission"；
         * 空 name/phone 返回 "err-empty"，成功返回 "ok"，异常返回 "err:" + 简短信息。
         */
        @JavascriptInterface
        public String contactInsert(final String name, final String phone) {
            String n = name == null ? "" : name.trim();
            String p = phone == null ? "" : phone.trim();
            if (n.isEmpty() || p.isEmpty()) return "err-empty";
            if (checkSelfPermission(android.Manifest.permission.WRITE_CONTACTS)
                    != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{android.Manifest.permission.WRITE_CONTACTS}, 3002);
                return "need-permission";
            }
            try {
                ArrayList<ContentProviderOperation> ops = new ArrayList<>();
                // 新建空 RawContact
                ops.add(ContentProviderOperation.newInsert(ContactsContract.RawContacts.CONTENT_URI)
                        .withValue(ContactsContract.RawContacts.ACCOUNT_TYPE, null)
                        .withValue(ContactsContract.RawContacts.ACCOUNT_NAME, null)
                        .build());
                // 姓名行
                ops.add(ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                        .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                        .withValue(ContactsContract.Data.MIMETYPE,
                                ContactsContract.CommonDataKinds.StructuredName.CONTENT_ITEM_TYPE)
                        .withValue(ContactsContract.CommonDataKinds.StructuredName.DISPLAY_NAME, n)
                        .build());
                // 手机号码行
                ops.add(ContentProviderOperation.newInsert(ContactsContract.Data.CONTENT_URI)
                        .withValueBackReference(ContactsContract.Data.RAW_CONTACT_ID, 0)
                        .withValue(ContactsContract.Data.MIMETYPE,
                                ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE)
                        .withValue(ContactsContract.CommonDataKinds.Phone.NUMBER, p)
                        .withValue(ContactsContract.CommonDataKinds.Phone.TYPE,
                                ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE)
                        .build());
                getContentResolver().applyBatch(ContactsContract.AUTHORITY, ops);
                return "ok";
            } catch (Exception e) {
                return "err:" + e.getMessage();
            }
        }
    }
}
