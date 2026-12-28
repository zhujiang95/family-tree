package com.zhujiang.xiaojiating;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 桌面小组件：四象限概览（4×2，奶油米色风）。
 * 2×2 格子显示 4 个象限的 图标+计数+象限名，点格子/标题深链打开备忘待办四象限页。
 * 数据与旧组件共用 files/widget_data.json（契约 quad:[{name,icon,n}×4]）。
 */
public class XjtQuadWidgetProvider extends AppWidgetProvider {

    /** 整卡点击深链 requestCode（PendingIntent 匹配不看 extras，须全局唯一） */
    private static final int REQ_QUAD = 100;

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        RemoteViews views = buildViews(context);
        for (int id : appWidgetIds) {
            manager.updateAppWidget(id, views);
        }
    }

    @Override
    public void onEnabled(Context context) {
        // 第一个实例放上桌面时立即渲染一次，避免停留在 initialLayout 占位样式
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        manager.updateAppWidget(new ComponentName(context, XjtQuadWidgetProvider.class), buildViews(context));
    }

    /** JS 桥写完数据后由 MainActivity 一并调用，刷新全部实例 */
    public static void pushUpdate(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        manager.updateAppWidget(new ComponentName(context, XjtQuadWidgetProvider.class), buildViews(context));
    }

    /** 组装视图：4 个格子取 quad[0..3]，数据缺失/坏 JSON 显示占位文案并隐藏格子区 */
    private static RemoteViews buildViews(Context context) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_quad_layout);

        PendingIntent pi = XjtWidgetUtil.openMain(context, XjtWidgetUtil.MOD_MEMO, "tab=quad", REQ_QUAD);
        views.setOnClickPendingIntent(R.id.wq_title, pi);
        views.setOnClickPendingIntent(R.id.wq_c0, pi);
        views.setOnClickPendingIntent(R.id.wq_c1, pi);
        views.setOnClickPendingIntent(R.id.wq_c2, pi);
        views.setOnClickPendingIntent(R.id.wq_c3, pi);

        JSONObject data = XjtWidgetUtil.readData(context);
        boolean night = XjtWidgetUtil.isNight(context);
        // 深浅色主题（req9.1）：背景按 70% 档（本组件无 cfg 配置），全部文字按夜色覆盖
        applyTheme(views, night);
        views.setTextColor(R.id.wq_title, XjtWidgetUtil.colorTitle(night));
        views.setTextColor(R.id.wq_time, XjtWidgetUtil.colorSecondary(night));

        if (data == null) {
            showEmpty(views, XjtWidgetUtil.PLACEHOLDER, night);
            XjtWidgetUtil.setFooter(views, R.id.wq_time, null);
            return views;
        }

        JSONArray quad = data.optJSONArray("quad");
        if (quad == null || quad.length() == 0) {
            showEmpty(views, "暂无象限数据", night);
        } else {
            views.setViewVisibility(R.id.wq_empty, View.GONE);
            for (int i = 0; i < 4; i++) {
                JSONObject o = i < quad.length() ? quad.optJSONObject(i) : null;
                views.setTextViewText(tileIconId(i), o == null ? "" : o.optString("icon", ""));
                views.setTextColor(tileIconId(i), XjtWidgetUtil.colorSecondary(night));
                views.setTextViewText(tileCountId(i), String.valueOf(o == null ? 0 : o.optInt("n", 0)));
                views.setTextColor(tileCountId(i), XjtWidgetUtil.colorTitle(night));
                views.setTextViewText(tileNameId(i), o == null ? "" : o.optString("name", ""));
                views.setTextColor(tileNameId(i), XjtWidgetUtil.colorSecondary(night));
                views.setViewVisibility(tileCellId(i), View.VISIBLE);
            }
        }
        XjtWidgetUtil.setFooter(views, R.id.wq_time, data);
        return views;
    }

    /** 深浅色换肤（req9.1）：根容器换 8 档背景，格子底色亮暗两套 */
    private static void applyTheme(RemoteViews views, boolean night) {
        XjtWidgetUtil.applyBg(views, R.id.wq_root, night, 3);
        for (int i = 0; i < 4; i++) {
            views.setInt(tileCellId(i), "setBackgroundResource",
                    night ? R.drawable.widget_tile_bg_dark : R.drawable.widget_tile_bg);
        }
    }

    /** 空态：显示占位文案并隐藏 2 行格子 */
    private static void showEmpty(RemoteViews views, String text, boolean night) {
        views.setTextViewText(R.id.wq_empty, text);
        views.setTextColor(R.id.wq_empty, XjtWidgetUtil.colorSecondary(night));
        views.setViewVisibility(R.id.wq_empty, View.VISIBLE);
        for (int i = 0; i < 4; i++) {
            views.setViewVisibility(tileCellId(i), View.GONE);
        }
    }

    private static int tileCellId(int i) {
        if (i == 0) return R.id.wq_c0;
        if (i == 1) return R.id.wq_c1;
        if (i == 2) return R.id.wq_c2;
        return R.id.wq_c3;
    }

    private static int tileIconId(int i) {
        if (i == 0) return R.id.wq_ic0;
        if (i == 1) return R.id.wq_ic1;
        if (i == 2) return R.id.wq_ic2;
        return R.id.wq_ic3;
    }

    private static int tileCountId(int i) {
        if (i == 0) return R.id.wq_n0;
        if (i == 1) return R.id.wq_n1;
        if (i == 2) return R.id.wq_n2;
        return R.id.wq_n3;
    }

    private static int tileNameId(int i) {
        if (i == 0) return R.id.wq_nm0;
        if (i == 1) return R.id.wq_nm1;
        if (i == 2) return R.id.wq_nm2;
        return R.id.wq_nm3;
    }
}
