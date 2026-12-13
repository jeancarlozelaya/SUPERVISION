package com.example

import android.os.Bundle
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.example.ui.theme.SupervisionTheme
import com.example.webview.LocalWebAssetServer
import com.example.webview.SupervisionWebScreen

class MainActivity : ComponentActivity() {

    private lateinit var assetServer: LocalWebAssetServer

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        assetServer = LocalWebAssetServer(applicationContext)
        configureServiceWorkerInterception(assetServer)

        setContent {
            SupervisionTheme {
                SupervisionWebScreen(assetServer = assetServer)
            }
        }
    }

    private fun configureServiceWorkerInterception(server: LocalWebAssetServer) {
        try {
            ServiceWorkerController.getInstance().setServiceWorkerClient(
                object : ServiceWorkerClient() {
                    override fun shouldInterceptRequest(request: WebResourceRequest?): WebResourceResponse? {
                        return server.shouldInterceptRequest(request)
                    }
                }
            )
        } catch (_: Exception) {
            // ServiceWorkerController unavailable on this WebView runtime
        }
    }
}
