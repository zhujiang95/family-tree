package com.zhujiang.xiaojiating;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 小组件共用静态工具：读缓存 JSON、天数文案、时间格式化、深链 PendingIntent、底部更新时间。
 * 奶油米色风新小组件与旧组件共用同一份 widget_data.json，工具收拢在此避免互相复制粘贴。
 */
public final class XjtWidgetUtil {

    private XjtWidgetUtil() {}

    /** JS 桥写入的数据文件（与 MainActivity.saveWidgetData 约定一致） */
    public static final String DATA_FILE = "widget_data.json";

    /** 无缓存数据（文件缺失/坏 JSON）时的占位提示 */
    public static final String PLACEHOLDER = "打开「小家庭」同步数据";

    /** 深链目标模块目录名（与 assets/www/modules 一致） */
    public static final String MOD_MEMO = "memo-todo";
    public static final String MOD_CALENDAR = "time-calendar";
    public static final String MOD_BELONGING = "belonging-mgr";

    // ---------- 深浅色主题（req9.1）：8 档背景 + 4 类主题色 ----------

    /**
     * 系统当前是否深色（暗夜）模式。
     * 小组件无法用 values-night 资源目录（RemoteViews 渲染由宿主桌面完成），
     * 只能读应用自身配置，应用未跟随系统时以系统 uiMode 为准。
     */
    public static boolean isNight(Context context) {
        int mode = context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    /**
     * 给根容器换背景（req9.1）：按 深浅色 × 透明度档位 从 8 个背景 drawable 里选。
     * opacity: 1=最透(15%) 2=45% 3=70% 4=不透明；越界一律回落 70% 档（与 cfg 缺省一致）。
     */
    public static void applyBg(RemoteViews views, int rootId, boolean night, int opacity) {
        if (opacity < 1 || opacity > 4) opacity = 3;
        int res;
        if (night) {
            if (opacity == 1) res = R.drawable.widget_bg_dark_15;
            else if (opacity == 2) res = R.drawable.widget_bg_dark_45;
            else if (opacity == 4) res = R.drawable.widget_bg_dark_100;
            else res = R.drawable.widget_bg_dark_70;
        } else {
            if (opacity == 1) res = R.drawable.widget_bg_light_15;
            else if (opacity == 2) res = R.drawable.widget_bg_light_45;
            else if (opacity == 4) res = R.drawable.widget_bg_light_100;
            else res = R.drawable.widget_bg_light_70;
        }
        views.setInt(rootId, "setBackgroundResource", res);
    }

    /** 标题色：亮 #3A3630 / 暗 #E8E4DC */
    public static int colorTitle(boolean night) { return night ? 0xFFE8E4DC : 0xFF3A3630; }

    /** 正文色：亮 #5A544A / 暗 #D5D0C6 */
    public static int colorBody(boolean night) { return night ? 0xFFD5D0C6 : 0xFF5A544A; }

    /** 次要色（时间/空态/占位）：亮 #8A8276 / 暗 #9A938A */
    public static int colorSecondary(boolean night) { return night ? 0xFF9A938A : 0xFF8A8276; }

    /** 强调色（＋/⚙ 等操作入口）：亮 #C05A3A / 暗 #E08A6A */
    public static int colorAccent(boolean night) { return night ? 0xFFE08A6A : 0xFFC05A3A; }

    /** 行分隔线色：亮 #E8E0CC / 暗 #3A342E（与布局默认一致，深色时整体换暗线） */
    public static int colorLine(boolean night) { return night ? 0xFF3A342E : 0xFFE8E0CC; }

    // ---------- cfg 读取：一律 opt*，缺失/越界兜底，绝不因缺字段崩溃 ----------

    /** 读 cfg.<section>.opacity（1 最透..4 不透明），缺失/越界回落 70% 档=3 */
    public static int optOpacity(JSONObject data, String section) {
        JSONObject cfg = data == null ? null : data.optJSONObject("cfg");
        JSONObject sec = cfg == null ? null : cfg.optJSONObject(section);
        int op = sec == null ? 0 : sec.optInt("opacity", 0);
        return (op >= 1 && op <= 4) ? op : 3;
    }

    /** 读 cfg.<section>.count，缺失回落 def，并夹到 [1,max]（行数上限由布局决定） */
    public static int optCount(JSONObject data, String section, int def, int max) {
        JSONObject cfg = data == null ? null : data.optJSONObject("cfg");
        JSONObject sec = cfg == null ? null : cfg.optJSONObject(section);
        int n = sec == null ? 0 : sec.optInt("count", 0);
        if (n < 1) n = def;
        return Math.min(n, max);
    }

    /** 读 cfg.<section>.showDue（是否显示截止日），缺失默认 true */
    public static boolean optShowDue(JSONObject data, String section) {
        JSONObject cfg = data == null ? null : data.optJSONObject("cfg");
        JSONObject sec = cfg == null ? null : cfg.optJSONObject(section);
        return sec == null || sec.optBoolean("showDue", true);
    }

    // ---------- 行渲染 / requestCode（req9.2/9.3） ----------

    /**
     * 「·M/D」截止徽标：due 形如 2026-12-30；不展示/缺失/解析失败返回空串。
     */
    public static String dueBadge(String due, boolean showDue) {
        if (!showDue || due == null) return "";
        String[] p = due.split("-");
        if (p.length < 3) return "";
        try {
            return " ·" + Integer.parseInt(p[1]) + "/" + Integer.parseInt(p[2]);
        } catch (NumberFormatException e) {
            return "";
        }
    }

    /**
     * 待办行文案：未完成「☐ 文本 ·M/D」；已完成「☑ 文本」（灰显，不带截止日）。
     * text 缺失/为空返回空串（调用方跳过该行）。
     */
    public static String todoRowText(JSONObject e, boolean showDue) {
        if (e == null) return "";
        String t = e.optString("text", "");
        if (t.isEmpty()) return "";
        boolean done = e.optBoolean("done", false);
        return (done ? "☑ " : "☐ ") + t + (done ? "" : dueBadge(e.optString("due", ""), showDue));
    }

    /** 从 wTodo/wQuadList 里顺序取前 max 条非空条目（JS 侧已按配置过滤排序，这里只做防越界截断） */
    public static JSONArray takeRows(JSONArray arr, int max) {
        JSONArray out = new JSONArray();
        if (arr == null) return out;
        for (int i = 0; i < arr.length() && out.length() < max; i++) {
            JSONObject e = arr.optJSONObject(i);
            if (e == null || e.optString("text", "").isEmpty()) continue;
            out.put(e);
        }
        return out;
    }

    /** 行级 requestCode：100000 + appWidgetId*20 + 行号(0..9)。PendingIntent 匹配不看 extras，须全应用唯一 */
    public static int reqRow(int appWidgetId, int row) {
        return 100000 + appWidgetId * 20 + row;
    }

    /** 按钮级 requestCode：90000 + appWidgetId*20 + 序号(0..9) */
    public static int reqBtn(int appWidgetId, int idx) {
        return 90000 + appWidgetId * 20 + idx;
    }

    /**
     * 读 files/widget_data.json 并解析为 JSONObject。
     * 容错：文件缺失或 JSON 损坏一律返回 null，由调用方用占位文案兜底。
     */
    public static JSONObject readData(Context context) {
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

    /** 天数渲染：0→今天、1→明天、负→过 N 天、其余→N 天 */
    public static String daysText(int days) {
        if (days == 0) return "今天";
        if (days == 1) return "明天";
        if (days < 0) return "过 " + (-days) + " 天";
        return days + " 天";
    }

    /** HH:mm 格式化（pushTs 为 JS 侧 Date.now() 毫秒时间戳） */
    public static String fmtHHmm(long ts) {
        return new SimpleDateFormat("HH:mm", Locale.CHINA).format(new Date(ts));
    }

    /** 底部右侧「HH:mm 更新」；pushTs 缺失（数据缺失/损坏）时隐藏 */
    public static void setFooter(RemoteViews views, int timeId, JSONObject data) {
        long ts = data == null ? 0 : data.optLong("pushTs", 0);
        if (ts > 0) {
            views.setTextViewText(timeId, fmtHHmm(ts) + " 更新");
            views.setViewVisibility(timeId, View.VISIBLE);
        } else {
            views.setViewVisibility(timeId, View.GONE);
        }
    }

    /** 列表行间分隔线：仅相邻两行都可见时显示（行隐藏后避免孤零零一段线） */
    public static void setSeparators(RemoteViews views, int[] sepIds, boolean[] shown) {
        for (int s = 0; s < sepIds.length; s++) {
            boolean both = shown[s] && s + 1 < shown.length && shown[s + 1];
            views.setViewVisibility(sepIds[s], both ? View.VISIBLE : View.GONE);
        }
    }

    /** 列表型小组件空态：显示空态文案并隐藏全部行与分隔线 */
    public static void showListEmpty(RemoteViews views, int emptyId, String text, int[] rowIds, int[] sepIds) {
        views.setTextViewText(emptyId, text);
        views.setViewVisibility(emptyId, View.VISIBLE);
        for (int id : rowIds) views.setViewVisibility(id, View.GONE);
        for (int id : sepIds) views.setViewVisibility(id, View.GONE);
    }

    /**
     * 构建「打开主界面并深链到指定模块」的 PendingIntent：
     * open=模块目录名，arg=查询串（无 ?，如 "tab=quad" / "cat=b3" / "open=i12"）。
     * requestCode 必须全应用唯一：PendingIntent 匹配不看 extras，不同目标共用码会互相覆盖。
     */
    public static PendingIntent openMain(Context context, String open, String arg, int requestCode) {
        Intent i = new Intent(context, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (open != null && !open.isEmpty()) {
            i.putExtra("open", open);
            if (arg != null && !arg.isEmpty()) i.putExtra("arg", arg);
        }
        return PendingIntent.getActivity(context, requestCode, i,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
