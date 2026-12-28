package com.zhujiang.xiaojiating;

import android.content.Context;

/** 象限待办列表小组件：q0 重要且紧急 */
public class XjtQuadList0WidgetProvider extends XjtQuadListBase {

    @Override
    protected int quadIndex() {
        return 0;
    }

    @Override
    protected Class<?> providerClass() {
        return XjtQuadList0WidgetProvider.class;
    }

    /** JS 桥写完数据后由 MainActivity 一并调用；逐实例刷新（requestCode 含 widgetId） */
    public static void pushUpdate(Context context) {
        pushAll(context, XjtQuadList0WidgetProvider.class, 0);
    }
}
