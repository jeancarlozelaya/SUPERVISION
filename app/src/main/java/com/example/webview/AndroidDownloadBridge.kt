package com.example.webview

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.widget.Toast
import androidx.core.content.FileProvider
import com.example.R
import java.io.File
import java.io.FileOutputStream

/**
 * Bridges client-side `blob:` and `data:` downloads (PDF reports, photos, JSON backups)
 * from the WebView into Android's Downloads collection and Share/Open chooser.
 */
class AndroidDownloadBridge(private val context: Context) {

    private val mainHandler = Handler(Looper.getMainLooper())

    companion object {
        const val JS_INTERFACE_NAME = "AndroidDownloadBridge"

        fun buildBlobFetchScript(blobUrl: String, suggestedFilename: String, mimeType: String): String {
            val safeUrl = blobUrl.replace("\\", "\\\\").replace("'", "\\'")
            val safeName = suggestedFilename.replace("\\", "\\\\").replace("'", "\\'")
            val safeMime = mimeType.replace("\\", "\\\\").replace("'", "\\'")
            return """
                (function() {
                    try {
                        fetch('$safeUrl')
                            .then(function(r) { return r.blob(); })
                            .then(function(blob) {
                                var reader = new FileReader();
                                reader.onloadend = function() {
                                    if (typeof reader.result === 'string' && window.$JS_INTERFACE_NAME) {
                                        window.$JS_INTERFACE_NAME.saveDataUrl(
                                            reader.result,
                                            '$safeName',
                                            blob.type || '$safeMime'
                                        );
                                    }
                                };
                                reader.readAsDataURL(blob);
                            })
                            .catch(function() {});
                    } catch (e) {}
                })();
            """.trimIndent()
        }
    }

    @JavascriptInterface
    fun saveDataUrl(dataUrl: String, fileName: String, mimeType: String) {
        val commaIndex = dataUrl.indexOf(',')
        if (commaIndex < 0) {
            showToast(context.getString(R.string.download_error_toast))
            return
        }

        val header = dataUrl.substring(0, commaIndex)
        val base64Body = dataUrl.substring(commaIndex + 1)
        val resolvedMime = mimeType.takeIf { it.isNotBlank() }
            ?: header.substringAfter("data:", "").substringBefore(";").takeIf { it.isNotBlank() }
            ?: "application/octet-stream"

        val bytes = try {
            Base64.decode(base64Body, Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            showToast(context.getString(R.string.download_error_toast))
            return
        }

        val sanitizedName = sanitizeFileName(fileName, resolvedMime)

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                saveToMediaStoreDownloads(bytes, sanitizedName, resolvedMime)
            }
            val cacheFile = saveToCacheDownloads(bytes, sanitizedName)
            showToast(context.getString(R.string.download_saved_toast, sanitizedName))
            openOrShareFile(cacheFile, resolvedMime)
        } catch (_: Exception) {
            showToast(context.getString(R.string.download_error_toast))
        }
    }

    private fun saveToMediaStoreDownloads(bytes: ByteArray, fileName: String, mimeType: String) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
            put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
        }
        val resolver = context.contentResolver
        val uri: Uri? = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
        if (uri != null) {
            resolver.openOutputStream(uri)?.use { out ->
                out.write(bytes)
            }
        }
    }

    private fun saveToCacheDownloads(bytes: ByteArray, fileName: String): File {
        val dir = File(context.cacheDir, "downloads").apply { mkdirs() }
        val target = File(dir, fileName)
        FileOutputStream(target).use { out ->
            out.write(bytes)
        }
        return target
    }

    private fun openOrShareFile(file: File, mimeType: String) {
        mainHandler.post {
            try {
                val uri = FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.fileprovider",
                    file
                )
                val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, mimeType)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                val shareIntent = Intent(Intent.ACTION_SEND).apply {
                    type = mimeType
                    putExtra(Intent.EXTRA_STREAM, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val chooser = Intent.createChooser(
                    viewIntent,
                    context.getString(R.string.share_file_title)
                ).apply {
                    putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(shareIntent))
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(chooser)
            } catch (_: Exception) {
                // Saved successfully in Downloads even if no viewer is installed
            }
        }
    }

    private fun sanitizeFileName(rawName: String, mimeType: String): String {
        val base = rawName
            .substringAfterLast('/')
            .substringAfterLast('\\')
            .replace(Regex("[^a-zA-Z0-9._\\- ]"), "_")
            .trim()
            .take(120)
        if (base.isNotBlank() && base.contains('.')) return base
        val ext = when {
            mimeType.contains("pdf", ignoreCase = true) -> "pdf"
            mimeType.contains("json", ignoreCase = true) -> "json"
            mimeType.contains("png", ignoreCase = true) -> "png"
            mimeType.contains("jpeg", ignoreCase = true) || mimeType.contains("jpg", ignoreCase = true) -> "jpg"
            else -> "bin"
        }
        val stem = base.ifBlank { "supervision_${System.currentTimeMillis()}" }
        return "$stem.$ext"
    }

    private fun showToast(message: String) {
        mainHandler.post {
            Toast.makeText(context.applicationContext, message, Toast.LENGTH_SHORT).show()
        }
    }
}
