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
 * 列表小组件：待办速览（今日事项 + 待办 + 临近到期 混合，最多 6 行）。
 * 数据与信息型小组件共用 files/widget_data.json（JS 桥 saveWidgetData 写入），
 * 契约字段：today:[{text}]、todos:[{text,q}]、cds:[{label,sub,days}]、quad:[{name,n}]。
 * 展示优先级：今日事项 > 待办 > 到期；行数按窗口高度自适应（放不下的隐藏）。
 */
public class XjtListWidgetProvider extends AppWidgetProvider {

    /** 与 XjtWidgetProvider 共用的数据文件 */
    private static final String DATA_FILE = "widget_data.json";

    /** 列表行数 */
    private static final int MAX_ROWS = 6;

    private static final String PLACEHOLDER = "打开「小家庭」同步待办数据";

    private static final String[] WEEKS = {"星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"};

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
        manager.updateAppWidget(new ComponentName(context, XjtListWidgetProvider.class), buildViews(context));
    }

    /** JS 桥写完数据后由 MainActivity 一并调用，刷新全部列表小组件实例 */
    public static void pushUpdate(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        manager.updateAppWidget(new ComponentName(context, XjtListWidgetProvider.class), buildViews(context));
    }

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

    /** 组装列表视图：行内容按「今日/待办/到期」顺序填充，不足的行隐藏 */
    private static RemoteViews buildViews(Context context) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_list_layout);

        // 深浅色主题（req9.1）：背景按 70% 档（本组件无 cfg 配置），全部文字按夜色覆盖
        boolean night = XjtWidgetUtil.isNight(context);
        XjtWidgetUtil.applyBg(views, R.id.widget_root, night, 3);
        views.setTextColor(R.id.tvl_date, XjtWidgetUtil.colorTitle(night));
        views.setTextColor(R.id.tvl_quad, XjtWidgetUtil.colorSecondary(night));
        for (int i = 0; i < MAX_ROWS; i++) views.setTextColor(rowId(i), XjtWidgetUtil.colorBody(night));

        Calendar now = Calendar.getInstance();
        views.setTextViewText(R.id.tvl_date,
                (now.get(Calendar.MONTH) + 1) + "月" + now.get(Calendar.DAY_OF_MONTH) + "日 "
                        + WEEKS[now.get(Calendar.DAY_OF_WEEK) - 1] + " · 待办速览");

        PendingIntent pi = PendingIntent.getActivity(context, 1,
                new Intent(context, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        views.setOnClickPendingIntent(R.id.widget_root, pi);

        JSONObject data = onDataReady(context);
        if (data == null) {
            views.setTextViewText(R.id.tvl_quad, "");
            setText(context, views, 0, PLACEHOLDER, night);
            hideFrom(views, 1);
            return views;
        }

        // 象限计数摘要：重要紧急·重要不紧急·紧急不重要·不紧急不重要
        String quadText = "";
        JSONArray quad = data.optJSONArray("quad");
        if (quad != null) {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < quad.length() && i < 4; i++) {
                if (i > 0) sb.append('·');
                sb.append(quad.optJSONObject(i) == null ? 0 : quad.optJSONObject(i).optInt("n", 0));
            }
            quadText = sb.toString();
        }
        views.setTextViewText(R.id.tvl_quad, quadText);

        String[] rows = new String[MAX_ROWS];
        int ri = 0;

        JSONArray today = data.optJSONArray("today");
        if (today != null) {
            for (int i = 0; i < today.length() && ri < MAX_ROWS; i++) {
                JSONObject e = today.optJSONObject(i);
                if (e == null) continue;
                String t = e.optString("text", "");
                if (!t.isEmpty()) rows[ri++] = "📍 " + t;
            }
        }

        JSONArray todos = data.optJSONArray("todos");
        if (todos != null) {
            for (int i = 0; i < todos.length() && ri < MAX_ROWS; i++) {
                JSONObject e = todos.optJSONObject(i);
                if (e == null) continue;
                String t = e.optString("text", "");
                if (!t.isEmpty()) rows[ri++] = "✔ " + t;
            }
        }

        JSONArray cds = data.optJSONArray("cds");
        if (cds != null) {
            for (int i = 0; i < cds.length() && ri < MAX_ROWS; i++) {
                JSONObject cd = cds.optJSONObject(i);
                if (cd == null) continue;
                String label = cd.optString("label", "");
                int days = cd.optInt("days", Integer.MIN_VALUE);
                if (label.isEmpty() || days == Integer.MIN_VALUE || days < 0 || days > 30) continue; // 只提醒近 30 天
                rows[ri++] = "⏳ " + label + " · " + daysText(days);
            }
        }

        for (int i = 0; i < MAX_ROWS; i++) {
            if (i < ri && rows[i] != null) setText(context, views, i, rows[i], night);
            else views.setViewVisibility(rowId(i), View.GONE);
        }
        return views;
    }

    /** 行渲染：正文色按深浅色取；占位行（数据缺失）用次要色 */
    private static void setText(Context context, RemoteViews views, int i, String text, boolean night) {
        boolean placeholder = PLACEHOLDER.equals(text);
        views.setTextColor(rowId(i), placeholder
                ? XjtWidgetUtil.colorSecondary(night) : XjtWidgetUtil.colorBody(night));
        views.setTextViewText(rowId(i), text);
        views.setViewVisibility(rowId(i), View.VISIBLE);
    }

    private static void hideFrom(RemoteViews views, int from) {
        for (int i = from; i < MAX_ROWS; i++) views.setViewVisibility(rowId(i), View.GONE);
    }

    private static String daysText(int days) {
        if (days == 0) return "今天";
        if (days == 1) return "明天";
        return days + " 天";
    }

    private static int rowId(int i) {
        switch (i) {
            case 0: return R.id.tvl_r0;
            case 1: return R.id.tvl_r1;
            case 2: return R.id.tvl_r2;
            case 3: return R.id.tvl_r3;
            case 4: return R.id.tvl_r4;
            default: return R.id.tvl_r5;
        }
    }
}
