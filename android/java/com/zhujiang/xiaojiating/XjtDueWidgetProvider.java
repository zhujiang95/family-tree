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
 * 桌面小组件：即将到期待办（2×4 竖版，奶油米色风）。
 * 标题「即将到期 · N条」+ 最多 6 行 dueSoon[]（text + · N天/明天/今天，行前空心圆环），
 * 行/标题点击深链打开备忘待办。
 */
public class XjtDueWidgetProvider extends AppWidgetProvider {

    /** 列表行数（与布局 wd_r0..r5 对应） */
    private static final int MAX_ROWS = 6;

    /** 整卡深链 requestCode（标题与行目标一致，共用一个 PendingIntent） */
    private static final int REQ_DUE = 310;

    /** 整卡无数据时的空态文案 */
    private static final String EMPTY_TEXT = "暂无即将到期";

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
        manager.updateAppWidget(new ComponentName(context, XjtDueWidgetProvider.class), buildViews(context));
    }

    /** JS 桥写完数据后由 MainActivity 一并调用，刷新全部实例 */
    public static void pushUpdate(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        manager.updateAppWidget(new ComponentName(context, XjtDueWidgetProvider.class), buildViews(context));
    }

    /** 组装视图：标题取 dueSoon 条数，行=text+·+剩余天数，不足的行隐藏 */
    private static RemoteViews buildViews(Context context) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_due_layout);
        // 行/标题目标一致：整卡绑同一个 PendingIntent 即可
        views.setOnClickPendingIntent(R.id.wd_root,
                XjtWidgetUtil.openMain(context, XjtWidgetUtil.MOD_MEMO, "", REQ_DUE));

        JSONObject data = XjtWidgetUtil.readData(context);
        boolean night = XjtWidgetUtil.isNight(context);
        // 深浅色主题（req9.1）：背景按 70% 档（本组件无 cfg 配置），全部文字按夜色覆盖
        applyTheme(views, night);
        views.setTextColor(R.id.wd_title, XjtWidgetUtil.colorTitle(night));
        views.setTextColor(R.id.wd_time, XjtWidgetUtil.colorSecondary(night));

        if (data == null) {
            views.setTextViewText(R.id.wd_title, "即将到期");
            XjtWidgetUtil.showListEmpty(views, R.id.wd_empty, XjtWidgetUtil.PLACEHOLDER, rowIds(), sepIds());
            views.setTextColor(R.id.wd_empty, XjtWidgetUtil.colorSecondary(night));
            XjtWidgetUtil.setFooter(views, R.id.wd_time, null);
            return views;
        }

        JSONArray arr = data.optJSONArray("dueSoon");
        int count = arr == null ? 0 : arr.length();
        views.setTextViewText(R.id.wd_title, "即将到期 · " + count + "条");
        if (count == 0) {
            XjtWidgetUtil.showListEmpty(views, R.id.wd_empty, EMPTY_TEXT, rowIds(), sepIds());
            views.setTextColor(R.id.wd_empty, XjtWidgetUtil.colorSecondary(night));
            XjtWidgetUtil.setFooter(views, R.id.wd_time, data);
            return views;
        }

        views.setViewVisibility(R.id.wd_empty, View.GONE);
        boolean[] shown = new boolean[MAX_ROWS];
        for (int i = 0; i < MAX_ROWS; i++) {
            JSONObject e = i < count ? arr.optJSONObject(i) : null;
            String t = e == null ? "" : e.optString("text", "");
            if (t.isEmpty()) {
                views.setViewVisibility(rowId(i), View.GONE);
                continue;
            }
            views.setTextViewText(rowId(i), t + " · " + XjtWidgetUtil.daysText(e.optInt("days", 0)));
            views.setViewVisibility(rowId(i), View.VISIBLE);
            shown[i] = true;
        }
        XjtWidgetUtil.setSeparators(views, sepIds(), shown);
        XjtWidgetUtil.setFooter(views, R.id.wd_time, data);
        return views;
    }

    /** 深浅色换肤（req9.1）：根容器换 8 档背景，行/分隔线按夜色覆盖 */
    private static void applyTheme(RemoteViews views, boolean night) {
        XjtWidgetUtil.applyBg(views, R.id.wd_root, night, 3);
        for (int id : rowIds()) views.setTextColor(id, XjtWidgetUtil.colorBody(night));
        for (int id : sepIds()) views.setInt(id, "setBackgroundColor", XjtWidgetUtil.colorLine(night));
    }

    private static int[] rowIds() {
        return new int[]{R.id.wd_r0, R.id.wd_r1, R.id.wd_r2, R.id.wd_r3, R.id.wd_r4, R.id.wd_r5};
    }

    private static int[] sepIds() {
        return new int[]{R.id.wd_s0, R.id.wd_s1, R.id.wd_s2, R.id.wd_s3, R.id.wd_s4};
    }

    private static int rowId(int i) {
        return rowIds()[i];
    }
}
