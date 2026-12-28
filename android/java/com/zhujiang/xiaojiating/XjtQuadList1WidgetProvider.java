package com.zhujiang.xiaojiating;

import android.content.Context;

/** 象限待办列表小组件：q1 重要不紧急 */
public class XjtQuadList1WidgetProvider extends XjtQuadListBase {

    @Override
    protected int quadIndex() {
        return 1;
    }

    @Override
    protected Class<?> providerClass() {
        return XjtQuadList1WidgetProvider.class;
    }

    /** JS 桥写完数据后由 MainActivity 一并调用；逐实例刷新（requestCode 含 widgetId） */
    public static void pushUpdate(Context context) {
        pushAll(context, XjtQuadList1WidgetProvider.class, 1);
    }
}
