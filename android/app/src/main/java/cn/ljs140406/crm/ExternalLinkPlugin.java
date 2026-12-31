package cn.ljs140406.crm;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 外链打开能力：用系统浏览器（Intent.ACTION_VIEW）打开 http/https 链接。
 * Capacitor WebView 里 window.open('_blank') 不可靠（可能静默失败或顶掉当前页），
 * 联系人台账等外部服务统一经此插件拉起系统浏览器，登录态也与系统浏览器共享。
 */
@CapacitorPlugin(name = "ExternalLink")
public class ExternalLinkPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (url == null || (!url.startsWith("https://") && !url.startsWith("http://"))) {
            call.reject("Invalid external URL");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Cannot open external URL", e);
        }
    }
}
