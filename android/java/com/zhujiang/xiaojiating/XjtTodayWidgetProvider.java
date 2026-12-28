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
 * 桌面小组件：今日待办（2×4 竖版，奶油米色风）。
 * 标题「今日待办 · N条」+ 最多 6 行 dueToday[]（行前空心圆环）；
 * src='cal' 的行点击深链打开时间日历，其余行/标题深链打开备忘待办。
 */
public class XjtTodayWidgetProvider extends AppWidgetProvider {

    /** 列表行数（与布局 wt_r0..r5 对应） */
    private static final int MAX_ROWS = 6;

    /** 深链 requestCode（PendingIntent 匹配不看 extras，不同目标须用不同码） */
    private static final int REQ_TITLE = 300;    // 标题 → memo-todo
    private static final int REQ_ROW_MT = 301;   // 行 → memo-todo
    private static final int REQ_ROW_CAL = 302;  // 行 → time-calendar

    /** 整卡无数据时的空态文案 */
    private static final String EMPTY_TEXT = "今日无待办";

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
        manager.updateAppWidget(new ComponentName(context, XjtTodayWidgetProvider.class), buildViews(context));
    }

    /** JS 桥写完数据后由 MainActivity 一并调用，刷新全部实例 */
    public static void pushUpdate(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        manager.updateAppWidget(new ComponentName(context, XjtTodayWidgetProvider.class), buildViews(context));
    }

    /** 组装视图：标题取 dueToday 条数，行内容 src 决定深链目标，不足的行隐藏 */
    private static RemoteViews buildViews(Context context) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_today_layout);
        views.setOnClickPendingIntent(R.id.wt_title,
                XjtWidgetUtil.openMain(context, XjtWidgetUtil.MOD_MEMO, "", REQ_TITLE));

        JSONObject data = XjtWidgetUtil.readData(context);
        boolean night = XjtWidgetUtil.isNight(context);
        // 深浅色主题（req9.1）：背景按 70% 档（本组件无 cfg 配置），全部文字按夜色覆盖
        applyTheme(views, night);
        views.setTextColor(R.id.wt_title, XjtWidgetUtil.colorTitle(night));
        views.setTextColor(R.id.wt_time, XjtWidgetUtil.colorSecondary(night));

        if (data == null) {
            views.setTextViewText(R.id.wt_title, "今日待办");
            XjtWidgetUtil.showListEmpty(views, R.id.wt_empty, XjtWidgetUtil.PLACEHOLDER, rowIds(), sepIds());
            views.setTextColor(R.id.wt_empty, XjtWidgetUtil.colorSecondary(night));
            XjtWidgetUtil.setFooter(views, R.id.wt_time, null);
            return views;
        }

        JSONArray arr = data.optJSONArray("dueToday");
        int count = arr == null ? 0 : arr.length();
        views.setTextViewText(R.id.wt_title, "今日待办 · " + count + "条");
        if (count == 0) {
            XjtWidgetUtil.showListEmpty(views, R.id.wt_empty, EMPTY_TEXT, rowIds(), sepIds());
            views.setTextColor(R.id.wt_empty, XjtWidgetUtil.colorSecondary(night));
            XjtWidgetUtil.setFooter(views, R.id.wt_time, data);
            return views;
        }

        views.setViewVisibility(R.id.wt_empty, View.GONE);
        boolean[] shown = new boolean[MAX_ROWS];
        for (int i = 0; i < MAX_ROWS; i++) {
            JSONObject e = i < count ? arr.optJSONObject(i) : null;
            String t = e == null ? "" : e.optString("text", "");
            if (t.isEmpty()) {
                views.setViewVisibility(rowId(i), View.GONE);
                continue;
            }
            views.setTextViewText(rowId(i), t);
            views.setViewVisibility(rowId(i), View.VISIBLE);
            shown[i] = true;
            boolean cal = "cal".equals(e.optString("src", ""));
            views.setOnClickPendingIntent(rowId(i), XjtWidgetUtil.openMain(context,
                    cal ? XjtWidgetUtil.MOD_CALENDAR : XjtWidgetUtil.MOD_MEMO, "",
                    cal ? REQ_ROW_CAL : REQ_ROW_MT));
        }
        XjtWidgetUtil.setSeparators(views, sepIds(), shown);
        XjtWidgetUtil.setFooter(views, R.id.wt_time, data);
        return views;
    }

    /** 深浅色换肤（req9.1）：根容器换 8 档背景，行/分隔线按夜色覆盖 */
    private static void applyTheme(RemoteViews views, boolean night) {
        XjtWidgetUtil.applyBg(views, R.id.wt_root, night, 3);
        for (int id : rowIds()) views.setTextColor(id, XjtWidgetUtil.colorBody(night));
        for (int id : sepIds()) views.setInt(id, "setBackgroundColor", XjtWidgetUtil.colorLine(night));
    }

    private static int[] rowIds() {
        return new int[]{R.id.wt_r0, R.id.wt_r1, R.id.wt_r2, R.id.wt_r3, R.id.wt_r4, R.id.wt_r5};
    }

    private static int[] sepIds() {
        return new int[]{R.id.wt_s0, R.id.wt_s1, R.id.wt_s2, R.id.wt_s3, R.id.wt_s4};
    }

    private static int rowId(int i) {
        return rowIds()[i];
    }
}
