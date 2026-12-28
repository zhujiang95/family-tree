package com.zhujiang.minifamily;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * WebView 壳：加载 assets/www 下的族谱应用，
 * 数据通过 localStorage 持久化在应用私有存储中。
 */
public class MainActivity extends Activity {

    /** 相册/文件选择请求码（WebChromeClient.onShowFileChooser 的配套 onActivityResult） */
    private static final int FILE_CHOOSER_REQUEST = 1101;

    private WebView webView;
    /** 进行中的文件选择回调：onShowFileChooser 登记，onActivityResult 消费后置 null */
    private ValueCallback<Uri[]> fileUploadCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = new WebView(this);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // localStorage 必须开启，否则数据无法保存
        webView.addJavascriptInterface(new NativeBridge(), "AndroidBridge");
        // 关键：Android 5.0+ 的 WebView 中 <input type=file> 点击必须由实现了
        // onShowFileChooser 的 WebChromeClient 接管，否则「从相册选择」点击无任何反应。
        webView.setWebChromeClient(new FileChooserChromeClient());
        webView.loadUrl("file:///android_asset/www/index.html");
    }

    @Override
    public void onBackPressed() {
        if (webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    /**
     * 相册/文件选择：把 JS 侧 input[type=file].click() 转发到系统选择器（ACTION_GET_CONTENT，
     * 仅图片），结果经 onActivityResult 回传给 WebView。不弹系统选择器时 JS 侧无任何反馈，
     * 这正是旧版「手机端点『从相册选择』无反应」的根因。
     */
    private class FileChooserChromeClient extends WebChromeClient {

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            // 上一次选择未结束又来新请求：先释放旧回调（必须回传一次，否则 WebView 会拒绝后续弹窗）
            if (fileUploadCallback != null) {
                fileUploadCallback.onReceiveValue(null);
                fileUploadCallback = null;
            }
            fileUploadCallback = callback;
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("image/*"); // 头像/相册均为图片
            if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true); // 生活相册支持多选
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
        if (requestCode != FILE_CHOOSER_REQUEST) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        ValueCallback<Uri[]> cb = fileUploadCallback;
        fileUploadCallback = null;
        if (cb == null) return;
        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) { // 多选（生活相册）
                ClipData clip = data.getClipData();
                int n = clip.getItemCount();
                results = new Uri[n];
                for (int i = 0; i < n; i++) {
                    results[i] = clip.getItemAt(i).getUri();
                }
            } else if (data.getData() != null) { // 单选（头像）
                results = new Uri[]{data.getData()};
            }
        }
        // 取消/失败传 null：WebView 侧恢复状态，可再次唤起选择器
        cb.onReceiveValue(results);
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
    }
}
