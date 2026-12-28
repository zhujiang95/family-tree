package com.zhujiang.xiaojiating;

import android.content.Context;

/** 象限待办列表小组件：q3 不紧急不重要 */
public class XjtQuadList3WidgetProvider extends XjtQuadListBase {

    @Override
    protected int quadIndex() {
        return 3;
    }

    @Override
    protected Class<?> providerClass() {
        return XjtQuadList3WidgetProvider.class;
    }

    /** JS 桥写完数据后由 MainActivity 一并调用；逐实例刷新（requestCode 含 widgetId） */
    public static void pushUpdate(Context context) {
        pushAll(context, XjtQuadList3WidgetProvider.class, 3);
    }
}
