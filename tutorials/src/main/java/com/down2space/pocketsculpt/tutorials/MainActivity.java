package com.down2space.pocketsculpt.tutorials;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.webkit.WebViewAssetLoader;

/** PocketSculpt Tutorials: lesson list and video player, fully offline. */
public class MainActivity extends Activity {
    private WebView web; private View full; private WebChromeClient.CustomViewCallback fullCb; private FrameLayout root;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this); web = new WebView(this); web.setBackgroundColor(0xFF121317); root.addView(web); setContentView(root); immersive();
        WebSettings s = web.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false); s.setAllowFileAccess(false); s.setTextZoom(100);
        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder().addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return loader.shouldInterceptRequest(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { Uri u = r.getUrl(); if ("appassets.androidplatform.net".equals(u.getHost())) return false; try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception e) { } return true; }
        });
        web.setWebChromeClient(new WebChromeClient() { // real fullscreen for the video player
            @Override public void onShowCustomView(View v, CustomViewCallback cb) { full = v; fullCb = cb; root.addView(v); web.setVisibility(View.GONE); immersive(); }
            @Override public void onHideCustomView() { if (full != null) { root.removeView(full); full = null; } web.setVisibility(View.VISIBLE); if (fullCb != null) fullCb.onCustomViewHidden(); }
        });
        if (state != null) web.restoreState(state); else web.loadUrl("https://appassets.androidplatform.net/assets/www/index.html");
    }
    private void immersive() { WindowInsetsController c = getWindow().getInsetsController(); if (c != null) { c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars()); c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE); } }
    @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) immersive(); }
    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }
    @Override protected void onPause() { super.onPause(); web.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override public void onBackPressed() { if (full != null) { web.getWebChromeClient().onHideCustomView(); return; } web.evaluateJavascript("window.back ? back() : false", v -> { if (!"true".equals(v)) moveTaskToBack(true); }); }
}
