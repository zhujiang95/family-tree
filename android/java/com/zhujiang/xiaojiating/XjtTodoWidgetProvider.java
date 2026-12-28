package com.zhujiang.xiaojiating;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;

/**
 * 桌面小组件：待办清单（交互版，req9.2）。
 * 顶部「待办清单 + 当日日期」（点击 wt=list 打开清单页）、右上「＋」(wt=add) 快捷新增、
 * 「⚙」(wt=cfg) 组件设置；中部最多 8 行待办（按 cfg.todo.count 截断），
 * 行点击 wt=toggle&tid=<id> 勾选/取消；底部 HH:mm 更新时间。
 * 数据优先 wTodo（JS 侧已按角色/已完成过滤排序），缺失回退旧 todos 纯文本（不绑行点击）。
 * 背景按 cfg.todo.opacity × 系统深浅色取 8 档背景（req9.1）。
 */
public class XjtTodoWidgetProvider extends AppWidgetProvider {

    /** 行数上限（与布局 wtd_r0..r7 行容器对应；实际显示条数=cfg.todo.count，≤8） */
    private static final int MAX_ROWS = 8;

    /** 按钮requestCode 序号：0=标题(清单页) 1=＋(快捷新增) 2=⚙(组件设置) */
    private static final int BTN_TITLE = 0;
    private static final int BTN_ADD = 1;
    private static final int BTN_CFG = 2;

    /** 数据在但没有任何待办时的空态文案 */
    private static final String EMPTY_TEXT = "暂无待办，点右上 ＋ 添加";

    /** widget_data.json 缺失/坏 JSON 时的占位文案 */
    private static final String NO_DATA_TEXT = "打开「小家庭」同步待办数据";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            manager.updateAppWidget(id, buildViews(context, id));
        }
    }

    @Override
    public void onEnabled(Context context) {
        pushAll(context);
    }

    /** JS 桥写完数据后由 MainActivity 一并调用；逐实例刷新（requestCode 含 widgetId，需逐个组装） */
    public static void pushUpdate(Context context) {
        pushAll(context);
    }

    /** 全量刷新本组件全部实例 */
    private static void pushAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, XjtTodoWidgetProvider.class));
        for (int id : ids) {
            manager.updateAppWidget(id, buildViews(context, id));
        }
    }

    /** 组装视图：标题/日期→清单页，＋→快捷新增，⚙→组件设置，行→勾选切换 */
    static RemoteViews buildViews(Context context, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_todo_layout);

        JSONObject data = XjtWidgetUtil.readData(context);
        boolean night = XjtWidgetUtil.isNight(context);
        XjtWidgetUtil.applyBg(views, R.id.wtd_root, night, XjtWidgetUtil.optOpacity(data, "todo"));

        // 顶部行：标题+日期 → 待办清单；＋ → 快捷新增；⚙ → 组件设置
        views.setOnClickPendingIntent(R.id.wtd_title, XjtWidgetUtil.openMain(context,
                XjtWidgetUtil.MOD_MEMO, "wt=list", XjtWidgetUtil.reqBtn(appWidgetId, BTN_TITLE)));
        views.setOnClickPendingIntent(R.id.wtd_date, XjtWidgetUtil.openMain(context,
                XjtWidgetUtil.MOD_MEMO, "wt=list", XjtWidgetUtil.reqBtn(appWidgetId, BTN_TITLE)));
        views.setOnClickPendingIntent(R.id.wtd_add, XjtWidgetUtil.openMain(context,
                XjtWidgetUtil.MOD_MEMO, "wt=add", XjtWidgetUtil.reqBtn(appWidgetId, BTN_ADD)));
        views.setOnClickPendingIntent(R.id.wtd_cfg, XjtWidgetUtil.openMain(context,
                XjtWidgetUtil.MOD_MEMO, "wt=cfg", XjtWidgetUtil.reqBtn(appWidgetId, BTN_CFG)));

        // 顶部/底部文字配色（布局 XML 为亮色默认值，渲染时按深浅色覆盖）
        views.setTextColor(R.id.wtd_title, XjtWidgetUtil.colorTitle(night));
        views.setTextColor(R.id.wtd_date, XjtWidgetUtil.colorSecondary(night));
        views.setTextColor(R.id.wtd_add, XjtWidgetUtil.colorAccent(night));
        views.setTextColor(R.id.wtd_cfg, XjtWidgetUtil.colorAccent(night));
        views.setTextColor(R.id.wtd_time, XjtWidgetUtil.colorSecondary(night));

        // 当日日期小字（原生计算，小组件常驻桌面不能依赖 JS 写入的缓存）
        Calendar now = Calendar.getInstance();
        views.setTextViewText(R.id.wtd_date,
                (now.get(Calendar.MONTH) + 1) + "/" + now.get(Calendar.DAY_OF_MONTH));

        int limit = XjtWidgetUtil.optCount(data, "todo", 6, MAX_ROWS);
        boolean showDue = XjtWidgetUtil.optShowDue(data, "todo");

        JSONArray wTodo = data == null ? null : data.optJSONArray("wTodo");
        if (wTodo != null && wTodo.length() > 0) {
            renderInteractiveRows(context, views, wTodo, limit, showDue, night, appWidgetId);
        } else {
            // wTodo 缺失：回退旧 todos 纯文本行（不带勾选态、不绑行点击）
            renderFallbackRows(views, data, limit, night);
        }
        XjtWidgetUtil.setFooter(views, R.id.wtd_time, data);
        return views;
    }

    /** 交互行：☐/☑ 前缀 + 截止日徽标，行点击 wt=toggle&tid=<id>，行号参与 requestCode */
    private static void renderInteractiveRows(Context context, RemoteViews views, JSONArray wTodo,
                                              int limit, boolean showDue, boolean night, int appWidgetId) {
        JSONArray rows = XjtWidgetUtil.takeRows(wTodo, Math.min(limit, MAX_ROWS));
        views.setViewVisibility(R.id.wtd_empty, View.GONE);
        for (int i = 0; i < MAX_ROWS; i++) {
            JSONObject e = i < rows.length() ? rows.optJSONObject(i) : null;
            String text = XjtWidgetUtil.todoRowText(e, showDue);
            if (text.isEmpty()) {
                views.setViewVisibility(rowId(i), View.GONE);
                continue;
            }
            views.setTextViewText(textId(i), text);
            views.setTextColor(textId(i), e.optBoolean("done", false)
                    ? XjtWidgetUtil.colorSecondary(night) : XjtWidgetUtil.colorBody(night));
            views.setViewVisibility(rowId(i), View.VISIBLE);
            views.setOnClickPendingIntent(rowId(i), XjtWidgetUtil.openMain(context,
                    XjtWidgetUtil.MOD_MEMO, "wt=toggle&tid=" + e.optString("id", ""),
                    XjtWidgetUtil.reqRow(appWidgetId, i)));
        }
    }

    /** 回退行：旧 todos 纯文本（兼容旧数据，不绑行点击），行数同样受 cfg.todo.count 约束 */
    private static void renderFallbackRows(RemoteViews views, JSONObject data, int limit, boolean night) {
        JSONArray todos = data == null ? null : data.optJSONArray("todos");
        String[] texts = new String[MAX_ROWS];
        int n = 0;
        if (todos != null) {
            for (int i = 0; i < todos.length() && n < MAX_ROWS; i++) {
                JSONObject e = todos.optJSONObject(i);
                String t = e == null ? "" : e.optString("text", "");
                if (!t.isEmpty()) texts[n++] = t;
            }
        }
        if (n == 0) {
            // 数据缺失与真没待办用不同文案，引导用户做对应动作
            showEmpty(views, data == null ? NO_DATA_TEXT : EMPTY_TEXT, night);
            return;
        }
        views.setViewVisibility(R.id.wtd_empty, View.GONE);
        for (int i = 0; i < MAX_ROWS; i++) {
            if (i < n && i < limit) {
                views.setTextViewText(textId(i), texts[i]);
                views.setTextColor(textId(i), XjtWidgetUtil.colorBody(night));
                views.setViewVisibility(rowId(i), View.VISIBLE);
            } else {
                views.setViewVisibility(rowId(i), View.GONE);
            }
        }
    }

    /** 空态：显示文案并隐藏全部行 */
    private static void showEmpty(RemoteViews views, String text, boolean night) {
        views.setTextViewText(R.id.wtd_empty, text);
        views.setTextColor(R.id.wtd_empty, XjtWidgetUtil.colorSecondary(night));
        views.setViewVisibility(R.id.wtd_empty, View.VISIBLE);
        for (int i = 0; i < MAX_ROWS; i++) views.setViewVisibility(rowId(i), View.GONE);
    }

    private static int rowId(int i) {
        switch (i) {
            case 0: return R.id.wtd_r0;
            case 1: return R.id.wtd_r1;
            case 2: return R.id.wtd_r2;
            case 3: return R.id.wtd_r3;
            case 4: return R.id.wtd_r4;
            case 5: return R.id.wtd_r5;
            case 6: return R.id.wtd_r6;
            default: return R.id.wtd_r7;
        }
    }

    private static int textId(int i) {
        switch (i) {
            case 0: return R.id.wtd_t0;
            case 1: return R.id.wtd_t1;
            case 2: return R.id.wtd_t2;
            case 3: return R.id.wtd_t3;
            case 4: return R.id.wtd_t4;
            case 5: return R.id.wtd_t5;
            case 6: return R.id.wtd_t6;
            default: return R.id.wtd_t7;
        }
    }
}
