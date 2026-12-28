package com.zhujiang.xiaojiating;

import android.content.Context;

/** 象限待办列表小组件：q2 紧急不重要 */
public class XjtQuadList2WidgetProvider extends XjtQuadListBase {

    @Override
    protected int quadIndex() {
        return 2;
    }

    @Override
    protected Class<?> providerClass() {
        return XjtQuadList2WidgetProvider.class;
    }

    /** JS 桥写完数据后由 MainActivity 一并调用；逐实例刷新（requestCode 含 widgetId） */
    public static void pushUpdate(Context context) {
        pushAll(context, XjtQuadList2WidgetProvider.class, 2);
    }
}
