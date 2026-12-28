package com.zhujiang.xiaojiating;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 桌面小组件：家当临期（4×3，奶油米色风）。
 * 标题「家当临期 · N条」+ 最多 4 行 belDue[]（icon+text+cat·剩余天数，days<0 文字红色），
 * 行点击深链打开家当管理定位到该条（belonging-mgr?open=<id>），标题打开家当管理。
 */
public class XjtBelDueWidgetProvider extends AppWidgetProvider {

    /** 列表行数（与布局 wbd_r0..r3 对应） */
    private static final int MAX_ROWS = 4;

    /** 深链 requestCode：每行深链到家当 id 不同（PendingIntent 匹配不看 extras），须逐行唯一 */
    private static final int REQ_ROW_BASE = 320;
    private static final int REQ_TITLE = 324;

    /** 行文字颜色：已过期红（深浅色共用，暗底上仍可读） */
    private static final int COLOR_OVERDUE = 0xFFC0392B;

    /** 整卡无数据时的空态文案 */
    private static final String EMPTY_TEXT = "暂无临期家当";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        RemoteViews views = buildViews(context);
        for (int id : appWidgetIds) {
            manager.updateAppWidget(id, views);
        }
    }

    @Override
    public void onEnabled(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        manager.updateAppWidget(new ComponentName(context, XjtBelDueWidgetProvider.class), buildViews(context));
    }

    /** JS 桥写完数据后由 MainActivity 一并调用，刷新全部实例 */
    public static void pushUpdate(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        manager.updateAppWidget(new ComponentName(context, XjtBelDueWidgetProvider.class), buildViews(context));
    }

    /** 组装视图：标题取 belDue 条数，行=icon+text+cat·剩余天数，过期行整行红色 */
    private static RemoteViews buildViews(Context context) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_beldue_layout);
        views.setOnClickPendingIntent(R.id.wbd_title,
                XjtWidgetUtil.openMain(context, XjtWidgetUtil.MOD_BELONGING, "", REQ_TITLE));

        JSONObject data = XjtWidgetUtil.readData(context);
        boolean night = XjtWidgetUtil.isNight(context);
        // 深浅色主题（req9.1）：背景按 70% 档（本组件无 cfg 配置），全部文字按夜色覆盖
        applyTheme(views, night);
        views.setTextColor(R.id.wbd_title, XjtWidgetUtil.colorTitle(night));
        views.setTextColor(R.id.wbd_time, XjtWidgetUtil.colorSecondary(night));

        if (data == null) {
            views.setTextViewText(R.id.wbd_title, "家当临期");
            XjtWidgetUtil.showListEmpty(views, R.id.wbd_empty, XjtWidgetUtil.PLACEHOLDER, rowIds(), sepIds());
            views.setTextColor(R.id.wbd_empty, XjtWidgetUtil.colorSecondary(night));
            XjtWidgetUtil.setFooter(views, R.id.wbd_time, null);
            return views;
        }

        JSONArray arr = data.optJSONArray("belDue");
        int count = arr == null ? 0 : arr.length();
        views.setTextViewText(R.id.wbd_title, "家当临期 · " + count + "条");
        if (count == 0) {
            XjtWidgetUtil.showListEmpty(views, R.id.wbd_empty, EMPTY_TEXT, rowIds(), sepIds());
            views.setTextColor(R.id.wbd_empty, XjtWidgetUtil.colorSecondary(night));
            XjtWidgetUtil.setFooter(views, R.id.wbd_time, data);
            return views;
        }

        views.setViewVisibility(R.id.wbd_empty, View.GONE);
        boolean[] shown = new boolean[MAX_ROWS];
        for (int i = 0; i < MAX_ROWS; i++) {
            JSONObject e = i < count ? arr.optJSONObject(i) : null;
            String text = e == null ? "" : e.optString("text", "");
            int days = e == null ? Integer.MIN_VALUE : e.optInt("days", Integer.MIN_VALUE);
            String id = e == null ? "" : e.optString("id", "");
            if (text.isEmpty() || days == Integer.MIN_VALUE || id.isEmpty()) {
                views.setViewVisibility(rowId(i), View.GONE);
                continue;
            }
            StringBuilder sb = new StringBuilder();
            sb.append(e.optString("icon", "")).append(text);
            String cat = e.optString("cat", "");
            if (!cat.isEmpty()) sb.append(" · ").append(cat);
            sb.append(" · ").append(XjtWidgetUtil.daysText(days));
            views.setTextViewText(rowId(i), sb.toString());
            views.setTextColor(rowId(i), days < 0 ? COLOR_OVERDUE : XjtWidgetUtil.colorBody(night));
            views.setViewVisibility(rowId(i), View.VISIBLE);
            shown[i] = true;
            views.setOnClickPendingIntent(rowId(i), XjtWidgetUtil.openMain(
                    context, XjtWidgetUtil.MOD_BELONGING, "open=" + id, REQ_ROW_BASE + i));
        }
        XjtWidgetUtil.setSeparators(views, sepIds(), shown);
        XjtWidgetUtil.setFooter(views, R.id.wbd_time, data);
        return views;
    }

    /** 深浅色换肤（req9.1）：根容器换 8 档背景，行/分隔线按夜色覆盖（正常行色在行循环里按天数定） */
    private static void applyTheme(RemoteViews views, boolean night) {
        XjtWidgetUtil.applyBg(views, R.id.wbd_root, night, 3);
        for (int id : sepIds()) views.setInt(id, "setBackgroundColor", XjtWidgetUtil.colorLine(night));
    }

    private static int[] rowIds() {
        return new int[]{R.id.wbd_r0, R.id.wbd_r1, R.id.wbd_r2, R.id.wbd_r3};
    }

    private static int[] sepIds() {
        return new int[]{R.id.wbd_s0, R.id.wbd_s1, R.id.wbd_s2};
    }

    private static int rowId(int i) {
        return rowIds()[i];
    }
}
