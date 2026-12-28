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
 * 桌面小组件：家当快捷入口（4×2，奶油米色风）。
 * 3×2 共 6 个格子取 belQuick[] 前 6（icon+name+「N 件」），点格子深链打开家当管理
 * 对应分类（belonging-mgr?cat=<id>），标题打开家当管理。
 */
public class XjtBelQuickWidgetProvider extends AppWidgetProvider {

    /** 格子数（与布局 wbk_c0..c5 对应） */
    private static final int MAX_TILES = 6;

    /** 深链 requestCode：每格分类 id 不同（PendingIntent 匹配不看 extras），须逐格唯一 */
    private static final int REQ_TILE_BASE = 330;
    private static final int REQ_TITLE = 336;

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
        manager.updateAppWidget(new ComponentName(context, XjtBelQuickWidgetProvider.class), buildViews(context));
    }

    /** JS 桥写完数据后由 MainActivity 一并调用，刷新全部实例 */
    public static void pushUpdate(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        manager.updateAppWidget(new ComponentName(context, XjtBelQuickWidgetProvider.class), buildViews(context));
    }

    /** 组装视图：6 个格子取 belQuick[0..5]，数据缺失/坏 JSON 显示占位文案并隐藏格子区 */
    private static RemoteViews buildViews(Context context) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_belquick_layout);
        views.setOnClickPendingIntent(R.id.wbk_title,
                XjtWidgetUtil.openMain(context, XjtWidgetUtil.MOD_BELONGING, "", REQ_TITLE));

        JSONObject data = XjtWidgetUtil.readData(context);
        boolean night = XjtWidgetUtil.isNight(context);
        // 深浅色主题（req9.1）：背景按 70% 档（本组件无 cfg 配置），全部文字/格子按夜色覆盖
        applyTheme(views, night);
        views.setTextColor(R.id.wbk_title, XjtWidgetUtil.colorTitle(night));
        views.setTextColor(R.id.wbk_time, XjtWidgetUtil.colorSecondary(night));

        if (data == null) {
            showEmpty(views, XjtWidgetUtil.PLACEHOLDER, night);
            XjtWidgetUtil.setFooter(views, R.id.wbk_time, null);
            return views;
        }

        JSONArray arr = data.optJSONArray("belQuick");
        if (arr == null || arr.length() == 0) {
            showEmpty(views, "暂无快捷入口", night);
        } else {
            views.setViewVisibility(R.id.wbk_empty, View.GONE);
            for (int i = 0; i < MAX_TILES; i++) {
                JSONObject o = i < arr.length() ? arr.optJSONObject(i) : null;
                String id = o == null ? "" : o.optString("id", "");
                String name = o == null ? "" : o.optString("name", "");
                if (o == null || id.isEmpty() || name.isEmpty()) {
                    views.setViewVisibility(tileCellId(i), View.GONE);
                    continue;
                }
                views.setTextViewText(tileIconId(i), o.optString("icon", ""));
                views.setTextColor(tileIconId(i), XjtWidgetUtil.colorBody(night));
                views.setTextViewText(tileNameId(i), name);
                views.setTextColor(tileNameId(i), XjtWidgetUtil.colorBody(night));
                views.setTextViewText(tileCountId(i), o.optInt("n", 0) + " 件");
                views.setTextColor(tileCountId(i), XjtWidgetUtil.colorSecondary(night));
                views.setViewVisibility(tileCellId(i), View.VISIBLE);
                views.setOnClickPendingIntent(tileCellId(i), XjtWidgetUtil.openMain(
                        context, XjtWidgetUtil.MOD_BELONGING, "cat=" + id, REQ_TILE_BASE + i));
            }
        }
        XjtWidgetUtil.setFooter(views, R.id.wbk_time, data);
        return views;
    }

    /** 深浅色换肤（req9.1）：根容器换 8 档背景，格子底色亮暗两套 */
    private static void applyTheme(RemoteViews views, boolean night) {
        XjtWidgetUtil.applyBg(views, R.id.wbk_root, night, 3);
        for (int i = 0; i < MAX_TILES; i++) {
            views.setInt(tileCellId(i), "setBackgroundResource",
                    night ? R.drawable.widget_tile_bg_dark : R.drawable.widget_tile_bg);
        }
    }

    /** 空态：显示占位文案并隐藏两行格子 */
    private static void showEmpty(RemoteViews views, String text, boolean night) {
        views.setTextViewText(R.id.wbk_empty, text);
        views.setTextColor(R.id.wbk_empty, XjtWidgetUtil.colorSecondary(night));
        views.setViewVisibility(R.id.wbk_empty, View.VISIBLE);
        for (int i = 0; i < MAX_TILES; i++) {
            views.setViewVisibility(tileCellId(i), View.GONE);
        }
    }

    private static int tileCellId(int i) {
        if (i == 0) return R.id.wbk_c0;
        if (i == 1) return R.id.wbk_c1;
        if (i == 2) return R.id.wbk_c2;
        if (i == 3) return R.id.wbk_c3;
        if (i == 4) return R.id.wbk_c4;
        return R.id.wbk_c5;
    }

    private static int tileIconId(int i) {
        if (i == 0) return R.id.wbk_ic0;
        if (i == 1) return R.id.wbk_ic1;
        if (i == 2) return R.id.wbk_ic2;
        if (i == 3) return R.id.wbk_ic3;
        if (i == 4) return R.id.wbk_ic4;
        return R.id.wbk_ic5;
    }

    private static int tileNameId(int i) {
        if (i == 0) return R.id.wbk_nm0;
        if (i == 1) return R.id.wbk_nm1;
        if (i == 2) return R.id.wbk_nm2;
        if (i == 3) return R.id.wbk_nm3;
        if (i == 4) return R.id.wbk_nm4;
        return R.id.wbk_nm5;
    }

    private static int tileCountId(int i) {
        if (i == 0) return R.id.wbk_n0;
        if (i == 1) return R.id.wbk_n1;
        if (i == 2) return R.id.wbk_n2;
        if (i == 3) return R.id.wbk_n3;
        if (i == 4) return R.id.wbk_n4;
        return R.id.wbk_n5;
    }
}
