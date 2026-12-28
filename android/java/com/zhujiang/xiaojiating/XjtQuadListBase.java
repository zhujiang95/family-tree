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
 * 象限待办列表小组件基类（4×3，req9.3 交互版）：标题=象限名+计数（点击 wt=quad 打开四象限页），
 * 右上「＋」(wt=quadadd&q=<本象限>) 快捷新增、「⚙」(wt=quadcfg) 组件设置，
 * 行取 wQuadList 中 q=本象限条目（☐/☑ 文案，行点击 wt=toggle&tid=<id> 勾选/取消），
 * wQuadList 缺失回退旧 quadItems 纯文本（不绑行点击）。
 * 0..3 四个子类共用同一布局与深链目标，仅取数下标不同；
 * requestCode 含 appWidgetId（同组件多实例互不覆盖），故逐实例组装刷新。
 */
public abstract class XjtQuadListBase extends AppWidgetProvider {

    /** 列表行数（与布局 wql_r0..r3 行容器对应） */
    private static final int MAX_ROWS = 4;

    /** 按钮requestCode 序号：0=标题(四象限页) 1=＋(快捷新增) 2=⚙(组件设置) */
    private static final int BTN_TITLE = 0;
    private static final int BTN_ADD = 1;
    private static final int BTN_CFG = 2;

    /** quad 数组缺失时的象限名兜底 */
    private static final String[] QUAD_NAMES = {"重要且紧急", "重要不紧急", "紧急不重要", "不紧急不重要"};

    /** 该实例对应象限下标 0..3 */
    protected abstract int quadIndex();

    /** 用于 ComponentName 定位自身 receiver */
    protected abstract Class<?> providerClass();

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            manager.updateAppWidget(id, buildViews(context, quadIndex(), id));
        }
    }

    @Override
    public void onEnabled(Context context) {
        pushAll(context, providerClass(), quadIndex());
    }

    /** 全量刷新 cls 的全部实例（requestCode 含 widgetId，需逐个组装）；子类 pushUpdate 复用 */
    static void pushAll(Context context, Class<?> cls, int qi) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, cls));
        for (int id : ids) {
            manager.updateAppWidget(id, buildViews(context, qi, id));
        }
    }

    /** 组装视图：标题=象限名+计数，行=wQuadList 按 q 过滤（回退 quadItems），点击勾选切换 */
    static RemoteViews buildViews(Context context, int qi, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_quad_list_layout);

        JSONObject data = XjtWidgetUtil.readData(context);
        boolean night = XjtWidgetUtil.isNight(context);
        XjtWidgetUtil.applyBg(views, R.id.wql_root, night, XjtWidgetUtil.optOpacity(data, "quad"));

        // 顶部按钮：标题→四象限页；＋→本象限快捷新增；⚙→组件设置
        views.setOnClickPendingIntent(R.id.wql_title, XjtWidgetUtil.openMain(context,
                XjtWidgetUtil.MOD_MEMO, "wt=quad", XjtWidgetUtil.reqBtn(appWidgetId, BTN_TITLE)));
        views.setOnClickPendingIntent(R.id.wql_add, XjtWidgetUtil.openMain(context,
                XjtWidgetUtil.MOD_MEMO, "wt=quadadd&q=" + qi, XjtWidgetUtil.reqBtn(appWidgetId, BTN_ADD)));
        views.setOnClickPendingIntent(R.id.wql_cfg, XjtWidgetUtil.openMain(context,
                XjtWidgetUtil.MOD_MEMO, "wt=quadcfg", XjtWidgetUtil.reqBtn(appWidgetId, BTN_CFG)));

        // 顶部/空态/分隔线配色（布局 XML 为亮色默认值，渲染时按深浅色覆盖）
        views.setTextColor(R.id.wql_title, XjtWidgetUtil.colorTitle(night));
        views.setTextColor(R.id.wql_add, XjtWidgetUtil.colorAccent(night));
        views.setTextColor(R.id.wql_cfg, XjtWidgetUtil.colorAccent(night));
        views.setTextColor(R.id.wql_empty, XjtWidgetUtil.colorSecondary(night));
        for (int s = 0; s < sepIds().length; s++) {
            views.setInt(sepIds()[s], "setBackgroundColor", XjtWidgetUtil.colorLine(night));
        }

        if (data == null) {
            views.setTextViewText(R.id.wql_title, QUAD_NAMES[qi]);
            showEmpty(views, XjtWidgetUtil.PLACEHOLDER, night);
            XjtWidgetUtil.setFooter(views, R.id.wql_time, null);
            return views;
        }
        views.setTextColor(R.id.wql_time, XjtWidgetUtil.colorSecondary(night));

        // 象限名：quad 数组可覆盖兜底名（wQuadList 本身不带名字）
        String name = QUAD_NAMES[qi];
        JSONArray quad = data.optJSONArray("quad");
        if (quad != null && qi < quad.length()) {
            JSONObject o = quad.optJSONObject(qi);
            if (o != null) name = o.optString("name", name);
        }

        JSONArray wQuadList = data.optJSONArray("wQuadList");
        if (wQuadList != null) {
            // 新契约：按 q 过滤本象限条目（JS 侧已按角色/已完成过滤排序），行可勾选
            JSONArray mine = new JSONArray();
            int total = 0;
            for (int i = 0; i < wQuadList.length(); i++) {
                JSONObject e = wQuadList.optJSONObject(i);
                if (e == null || e.optInt("q", -1) != qi) continue;
                if (e.optString("text", "").isEmpty()) continue;
                total++;
                if (mine.length() < MAX_ROWS) mine.put(e);
            }
            views.setTextViewText(R.id.wql_title, name + " · " + total);
            renderRows(context, views, mine, XjtWidgetUtil.optShowDue(data, "quad"), night, appWidgetId);
        } else {
            // 回退旧 quadItems.qN[] 纯文本（「○ 」前缀近似原圆环视觉，不绑行点击）
            int total = 0;
            JSONObject qo = quad == null ? null : (qi < quad.length() ? quad.optJSONObject(qi) : null);
            if (qo != null) total = qo.optInt("n", 0);
            views.setTextViewText(R.id.wql_title, name + " · " + total);
            renderFallback(views, data, qi, night);
        }
        XjtWidgetUtil.setFooter(views, R.id.wql_time, data);
        return views;
    }

    /** 交互行：☐/☑ 前缀 + 截止日徽标（cfg.quad.showDue），行点击 wt=toggle&tid=<id> */
    private static void renderRows(Context context, RemoteViews views, JSONArray mine,
                                   boolean showDue, boolean night, int appWidgetId) {
        if (mine.length() == 0) {
            showEmpty(views, "该象限暂无待办", night);
            return;
        }
        views.setViewVisibility(R.id.wql_empty, View.GONE);
        boolean[] shown = new boolean[MAX_ROWS];
        for (int i = 0; i < MAX_ROWS; i++) {
            JSONObject e = i < mine.length() ? mine.optJSONObject(i) : null;
            if (e == null) {
                views.setViewVisibility(rowId(i), View.GONE);
                continue;
            }
            views.setTextViewText(textId(i), XjtWidgetUtil.todoRowText(e, showDue));
            views.setTextColor(textId(i), e.optBoolean("done", false)
                    ? XjtWidgetUtil.colorSecondary(night) : XjtWidgetUtil.colorBody(night));
            views.setViewVisibility(rowId(i), View.VISIBLE);
            shown[i] = true;
            views.setOnClickPendingIntent(rowId(i), XjtWidgetUtil.openMain(context,
                    XjtWidgetUtil.MOD_MEMO, "wt=toggle&tid=" + e.optString("id", ""),
                    XjtWidgetUtil.reqRow(appWidgetId, i)));
        }
        XjtWidgetUtil.setSeparators(views, sepIds(), shown);
    }

    /** 回退行：quadItems.qN[].text +〔role〕，纯文本不绑行点击 */
    private static void renderFallback(RemoteViews views, JSONObject data, int qi, boolean night) {
        JSONObject quadItems = data.optJSONObject("quadItems");
        JSONArray items = quadItems == null ? null : quadItems.optJSONArray("q" + qi);
        String[] texts = new String[MAX_ROWS];
        int ri = 0;
        if (items != null) {
            for (int i = 0; i < items.length() && ri < MAX_ROWS; i++) {
                JSONObject e = items.optJSONObject(i);
                if (e == null) continue;
                String t = e.optString("text", "");
                if (t.isEmpty()) continue;
                String role = e.optString("role", "");
                texts[ri++] = "○ " + (role.isEmpty() ? t : t + "〔" + role + "〕");
            }
        }
        if (ri == 0) {
            showEmpty(views, "该象限暂无待办", night);
            return;
        }
        views.setViewVisibility(R.id.wql_empty, View.GONE);
        boolean[] shown = new boolean[MAX_ROWS];
        for (int i = 0; i < MAX_ROWS; i++) {
            if (i < ri) {
                views.setTextViewText(textId(i), texts[i]);
                views.setTextColor(textId(i), XjtWidgetUtil.colorBody(night));
                views.setViewVisibility(rowId(i), View.VISIBLE);
                shown[i] = true;
            } else {
                views.setViewVisibility(rowId(i), View.GONE);
            }
        }
        XjtWidgetUtil.setSeparators(views, sepIds(), shown);
    }

    /** 空态：显示空态文案并隐藏全部行与分隔线 */
    private static void showEmpty(RemoteViews views, String text, boolean night) {
        XjtWidgetUtil.showListEmpty(views, R.id.wql_empty, text, rowIds(), sepIds());
    }

    private static int[] rowIds() {
        return new int[]{R.id.wql_r0, R.id.wql_r1, R.id.wql_r2, R.id.wql_r3};
    }

    private static int[] sepIds() {
        return new int[]{R.id.wql_s0, R.id.wql_s1, R.id.wql_s2};
    }

    private static int rowId(int i) {
        return rowIds()[i];
    }

    private static int textId(int i) {
        switch (i) {
            case 0: return R.id.wql_t0;
            case 1: return R.id.wql_t1;
            case 2: return R.id.wql_t2;
            default: return R.id.wql_t3;
        }
    }
}
