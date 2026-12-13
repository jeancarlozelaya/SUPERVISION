package com.example.webview

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.IOException
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

/**
 * Serves the bundled standalone web module from `assets/www/` on `https://localhost/`.
 * Preserves Firebase Authorized Domain compatibility (`localhost`), Spanish UTF-8 filenames,
 * and standard HTTPS security context for Geolocation, IndexedDB, and Service Workers.
 */
class LocalWebAssetServer(context: Context) {

    private val assetManager = context.applicationContext.assets

    companion object {
        const val LOCAL_HOST = "localhost"
        const val START_URL = "https://localhost/Pag%20-%20Reporte%20de%20Supervisi%C3%B3n.html"
        private const val ASSET_ROOT = "www"
    }

    fun isLocalHost(uri: Uri?): Boolean {
        if (uri == null) return false
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        return (scheme == "https" || scheme == "http") && host == LOCAL_HOST
    }

    fun shouldInterceptRequest(request: WebResourceRequest?): WebResourceResponse? {
        val uri = request?.url ?: return null
        if (!isLocalHost(uri)) return null
        return serveUri(uri)
    }

    private fun serveUri(uri: Uri): WebResourceResponse {
        val rawPath = uri.path.orEmpty().trimStart('/')
        val decodedPath = decodePathSafely(rawPath)
        val relativePath = if (decodedPath.isBlank()) "index.html" else decodedPath

        if (!isSafeRelativePath(relativePath)) {
            return notFoundResponse()
        }

        val candidates = buildList {
            add(relativePath)
            if (rawPath.isNotBlank() && rawPath != relativePath && isSafeRelativePath(rawPath)) {
                add(rawPath)
            }
            if (relativePath.startsWith("Imágenes/pwa/") && relativePath.endsWith(".png", ignoreCase = true)) {
                add("Imágenes/Icono.png")
            }
        }

        for (candidate in candidates) {
            val assetPath = "$ASSET_ROOT/$candidate"
            try {
                val stream = assetManager.open(assetPath)
                val (mimeType, encoding) = resolveMimeAndEncoding(candidate)
                val headers = mutableMapOf(
                    "Access-Control-Allow-Origin" to "https://$LOCAL_HOST",
                    "Cache-Control" to "no-cache"
                )
                if (candidate.endsWith("sw-index.js", ignoreCase = true)) {
                    headers["Service-Worker-Allowed"] = "/"
                }
                return WebResourceResponse(
                    mimeType,
                    encoding,
                    200,
                    "OK",
                    headers,
                    stream
                )
            } catch (_: IOException) {
                // Try next candidate
            }
        }

        return notFoundResponse()
    }

    private fun decodePathSafely(rawPath: String): String {
        return try {
            URLDecoder.decode(rawPath, StandardCharsets.UTF_8.name())
        } catch (_: IllegalArgumentException) {
            rawPath
        }
    }

    private fun isSafeRelativePath(path: String): Boolean {
        if (path.contains('\\') || path.contains('\u0000')) return false
        val segments = path.split('/')
        return segments.none { it == ".." || it == "." }
    }

    private fun resolveMimeAndEncoding(path: String): Pair<String, String?> {
        val lower = path.lowercase()
        return when {
            lower.endsWith(".html") || lower.endsWith(".htm") -> "text/html" to "UTF-8"
            lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript" to "UTF-8"
            lower.endsWith(".css") -> "text/css" to "UTF-8"
            lower.endsWith(".json") || lower.endsWith(".webmanifest") -> "application/json" to "UTF-8"
            lower.endsWith(".svg") -> "image/svg+xml" to "UTF-8"
            lower.endsWith(".png") -> "image/png" to null
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg" to null
            lower.endsWith(".webp") -> "image/webp" to null
            lower.endsWith(".gif") -> "image/gif" to null
            lower.endsWith(".ico") -> "image/x-icon" to null
            lower.endsWith(".woff2") -> "font/woff2" to null
            lower.endsWith(".woff") -> "font/woff" to null
            lower.endsWith(".ttf") -> "font/ttf" to null
            lower.endsWith(".pdf") -> "application/pdf" to null
            else -> "application/octet-stream" to null
        }
    }

    private fun notFoundResponse(): WebResourceResponse {
        return WebResourceResponse(
            "text/plain",
            "UTF-8",
            404,
            "Not Found",
            mapOf("Cache-Control" to "no-store"),
            ByteArrayInputStream("Not Found".toByteArray(StandardCharsets.UTF_8))
        )
    }
}
