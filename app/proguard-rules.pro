# Keep JavaScript interface methods for Android WebView bridge
-keepclassmembers class com.example.webview.AndroidDownloadBridge {
    @android.webkit.JavascriptInterface <methods>;
}
