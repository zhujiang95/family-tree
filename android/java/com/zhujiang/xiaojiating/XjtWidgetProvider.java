package com.zhujiang.xiaojiating;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.util.Calendar;

/**
 * 桌面小组件：显示 日期/星期（原生计算）+ 农历/天气 + 最多 3 条倒计时。
 * 数据由 WebView 主页经 JS 桥 saveWidgetData 写入 files/widget_data.json，
 * 写入完成后调用 pushUpdate 立即刷新全部实例；系统每 30 分钟也会定期 onUpdate。
 */
public class XjtWidgetProvider extends AppWidgetProvider {

    /** JS 桥写入的数据文件（与 MainActivity.saveWidgetData 约定一致） */
    private static final String DATA_FILE = "widget_data.json";

    /** 倒计时最多展示 3 条 */
    private static final int MAX_CD = 3;

    /** 无缓存数据（文件缺失/坏 JSON）时的占位提示 */
    private static final String PLACEHOLDER = "打开「小家庭」同步数据";

    /** 中文星期，下标对应 Calendar.DAY_OF_WEEK - 1（1=周日） */
    private static final String[] WEEKS = {"星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"};

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        RemoteViews views = buildRemoteViews(context);
        for (int id : appWidgetIds) {
            manager.updateAppWidget(id, views);
        }
    }

    @Override
    public void onEnabled(Context context) {
        // 第一个实例放上桌面时立即渲染一次，避免停留在 initialLayout 占位样式
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        manager.updateAppWidget(new ComponentName(context, XjtWidgetProvider.class), buildRemoteViews(context));
    }

    /** 写文件方（MainActivity.saveWidgetData）调用：通知全部实例立即刷新 */
    public static void pushUpdate(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        manager.updateAppWidget(new ComponentName(context, XjtWidgetProvider.class), buildRemoteViews(context));
    }

    /**
     * 读取缓存数据 files/widget_data.json 并解析为 JSONObject。
     * 容错：文件缺失或 JSON 损坏一律返回 null，由调用方用占位文案兜底。
     */
    private static JSONObject onDataReady(Context context) {
        File f = new File(context.getFilesDir(), DATA_FILE);
        if (!f.exists()) return null;
        try {
            FileInputStream fis = new FileInputStream(f);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) > 0) bos.write(buf, 0, n);
            fis.close();
            return new JSONObject(bos.toString("UTF-8"));
        } catch (Exception e) {
            return null;
        }
    }

    /** 组装小组件视图：日期/星期取当前时间，农历/天气/倒计时取缓存 JSON，缺数据的控件隐藏 */
    private static RemoteViews buildRemoteViews(Context context) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_layout);

        // 深浅色主题（req9.1）：背景按 70% 档（本组件无 cfg 配置），全部文字按夜色覆盖
        boolean night = XjtWidgetUtil.isNight(context);
        applyTheme(views, night);

        // 日期/星期由当前时间原生计算（小组件常驻桌面，日期必须自己走，不能依赖主页写入的缓存）
        Calendar now = Calendar.getInstance();
        views.setTextViewText(R.id.tv_date,
                (now.get(Calendar.MONTH) + 1) + "月" + now.get(Calendar.DAY_OF_MONTH) + "日");
        views.setTextViewText(R.id.tv_week, WEEKS[now.get(Calendar.DAY_OF_WEEK) - 1]);

        // 点击整块打开主界面
        PendingIntent pi = PendingIntent.getActivity(context, 0,
                new Intent(context, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        views.setOnClickPendingIntent(R.id.widget_root, pi);

        JSONObject data = onDataReady(context);
        if (data == null) {
            views.setTextViewText(R.id.tv_lunar, PLACEHOLDER);
            views.setViewVisibility(R.id.tv_wx, View.GONE);
            hideCountdowns(views, 0);
            return views;
        }

        // 天气行：wx 可为 null，字段缺省用空格拼接并跳过空值
        JSONObject wx = data.optJSONObject("wx");
        String wxText = wx == null ? "" : join(" ",
                wx.optString("icon", ""), wx.optString("text", ""),
                wx.optString("temp", ""), wx.optString("city", ""));
        if (wxText.isEmpty()) {
            views.setViewVisibility(R.id.tv_wx, View.GONE);
        } else {
            views.setTextViewText(R.id.tv_wx, wxText);
            views.setViewVisibility(R.id.tv_wx, View.VISIBLE);
        }

        // 农历行：无内容则隐藏
        String lunar = data.optString("lunar", "");
        if (lunar.isEmpty()) {
            views.setViewVisibility(R.id.tv_lunar, View.GONE);
        } else {
            views.setTextViewText(R.id.tv_lunar, lunar);
            views.setViewVisibility(R.id.tv_lunar, View.VISIBLE);
        }

        // 倒计时行：最多取 3 条；label 或 days 缺失视为无效行，直接隐藏
        JSONArray cds = data.optJSONArray("cds");
        int count = cds == null ? 0 : Math.min(cds.length(), MAX_CD);
        for (int i = 0; i < MAX_CD; i++) {
            JSONObject cd = i < count ? cds.optJSONObject(i) : null;
            int days = cd == null ? Integer.MIN_VALUE : cd.optInt("days", Integer.MIN_VALUE);
            if (cd == null || cd.optString("label", "").isEmpty() || days == Integer.MIN_VALUE) {
                views.setViewVisibility(cdId(i), View.GONE);
                continue;
            }
            StringBuilder sb = new StringBuilder();
            sb.append(cd.optString("icon", "")).append(cd.optString("label", ""));
            String sub = cd.optString("sub", "");
            if (!sub.isEmpty()) sb.append(" · ").append(sub);
            sb.append(" · ").append(daysText(days));
            views.setTextViewText(cdId(i), sb.toString());
            views.setViewVisibility(cdId(i), View.VISIBLE);
        }
        return views;
    }

    /** 深浅色换肤（req9.1）：根容器换 8 档背景，日期/星期/天气/农历/倒计时按夜色覆盖 */
    private static void applyTheme(RemoteViews views, boolean night) {
        XjtWidgetUtil.applyBg(views, R.id.widget_root, night, 3);
        views.setTextColor(R.id.tv_date, XjtWidgetUtil.colorTitle(night));
        views.setTextColor(R.id.tv_week, XjtWidgetUtil.colorSecondary(night));
        views.setTextColor(R.id.tv_wx, XjtWidgetUtil.colorSecondary(night));
        views.setTextColor(R.id.tv_lunar, XjtWidgetUtil.colorSecondary(night));
        for (int i = 0; i < MAX_CD; i++) views.setTextColor(cdId(i), XjtWidgetUtil.colorBody(night));
    }

    /** 从第 from 行起隐藏全部倒计时行 */
    private static void hideCountdowns(RemoteViews views, int from) {
        for (int i = from; i < MAX_CD; i++) {
            views.setViewVisibility(cdId(i), View.GONE);
        }
    }

    /** 天数渲染：0→今天、1→明天、负数→已过 N 天、其余→N 天 */
    private static String daysText(int days) {
        if (days == 0) return "今天";
        if (days == 1) return "明天";
        if (days < 0) return "已过 " + (-days) + " 天";
        return days + " 天";
    }

    /** 用分隔符拼接非空字段（天气行用） */
    private static String join(String sep, String... parts) {
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            if (p == null || p.isEmpty()) continue;
            if (sb.length() > 0) sb.append(sep);
            sb.append(p);
        }
        return sb.toString();
    }

    /** 倒计时行控件 id */
    private static int cdId(int i) {
        if (i == 0) return R.id.tv_cd0;
        if (i == 1) return R.id.tv_cd1;
        return R.id.tv_cd2;
    }
}
