package com.example.webview

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Message
import android.provider.MediaStore
import android.provider.Settings
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.example.R
import java.io.File

private data class PendingGeoRequest(
    val origin: String,
    val callback: GeolocationPermissions.Callback
)

private data class PendingFileChooser(
    val callback: ValueCallback<Array<Uri>>,
    val params: WebChromeClient.FileChooserParams
)

private val REQUIRED_STARTUP_PERMISSIONS = arrayOf(
    Manifest.permission.ACCESS_FINE_LOCATION,
    Manifest.permission.ACCESS_COARSE_LOCATION,
    Manifest.permission.CAMERA
)

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun SupervisionWebScreen(
    assetServer: LocalWebAssetServer
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current

    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var canGoBack by remember { mutableStateOf(false) }
    var progress by remember { mutableIntStateOf(0) }
    var initialLoaded by remember { mutableStateOf(false) }
    var loadError by remember { mutableStateOf<String?>(null) }

    var showPermissionBanner by remember { mutableStateOf(false) }
    var permanentlyDeniedPermissions by remember { mutableStateOf(false) }
    var bannerDismissed by remember { mutableStateOf(false) }

    var pendingGeoRequest by remember { mutableStateOf<PendingGeoRequest?>(null) }
    var pendingWebPermissionRequest by remember { mutableStateOf<PermissionRequest?>(null) }
    var pendingFileCallback by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }
    var pendingCameraFile by remember { mutableStateOf<File?>(null) }
    var pendingCameraChooser by remember { mutableStateOf<PendingFileChooser?>(null) }

    fun getMissingStartupPermissions(): Array<String> {
        return REQUIRED_STARTUP_PERMISSIONS.filter { perm ->
            ContextCompat.checkSelfPermission(context, perm) != PackageManager.PERMISSION_GRANTED
        }.toTypedArray()
    }

    fun hasEssentialPermissions(): Boolean {
        val hasLocation = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED || ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val hasCamera = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED
        return hasLocation && hasCamera
    }

    val startupPermissionsLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) {
        val allGranted = hasEssentialPermissions()
        showPermissionBanner = !allGranted && !bannerDismissed
        if (!allGranted) {
            val activity = context.findActivity()
            val missing = getMissingStartupPermissions()
            permanentlyDeniedPermissions = activity != null && missing.any { perm ->
                !ActivityCompat.shouldShowRequestPermissionRationale(activity, perm)
            }
        } else {
            permanentlyDeniedPermissions = false
        }
    }

    // Request location and camera permissions automatically on startup
    LaunchedEffect(Unit) {
        val missing = getMissingStartupPermissions()
        if (missing.isNotEmpty()) {
            startupPermissionsLauncher.launch(missing)
        }
    }

    // Re-check permissions when returning from Android Settings
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME && hasEssentialPermissions()) {
                showPermissionBanner = false
                permanentlyDeniedPermissions = false
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    val filePickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = pendingFileCallback
        pendingFileCallback = null
        val cameraUri = pendingCameraUri
        val cameraFile = pendingCameraFile
        pendingCameraUri = null
        pendingCameraFile = null

        if (callback == null) return@rememberLauncherForActivityResult

        val uris: Array<Uri>? = if (result.resultCode == Activity.RESULT_OK) {
            val data = result.data
            when {
                data?.clipData != null -> {
                    val clip = data.clipData!!
                    Array(clip.itemCount) { idx -> clip.getItemAt(idx).uri }
                }
                data?.data != null -> arrayOf(data.data!!)
                cameraUri != null && cameraFile != null && cameraFile.exists() && cameraFile.length() > 0L -> {
                    arrayOf(cameraUri)
                }
                else -> null
            }
        } else {
            null
        }
        callback.onReceiveValue(uris)
    }

    fun launchChooserInternal(
        callback: ValueCallback<Array<Uri>>,
        params: WebChromeClient.FileChooserParams,
        allowCamera: Boolean
    ) {
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = callback

        val acceptTypes = params.acceptTypes
            .filter { it.isNotBlank() }
            .ifEmpty { listOf("*/*") }
        val wantsImages = acceptTypes.any { it.startsWith("image/", ignoreCase = true) }

        val contentIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (acceptTypes.size == 1) acceptTypes.first() else "*/*"
            if (acceptTypes.size > 1) {
                putExtra(Intent.EXTRA_MIME_TYPES, acceptTypes.toTypedArray())
            }
            if (params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
        }

        val initialIntents = mutableListOf<Intent>()
        if (wantsImages && allowCamera) {
            try {
                val photoDir = File(context.cacheDir, "camera_photos").apply { mkdirs() }
                val photoFile = File(photoDir, "sup_${System.currentTimeMillis()}.jpg")
                val photoUri = FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.fileprovider",
                    photoFile
                )
                pendingCameraFile = photoFile
                pendingCameraUri = photoUri

                val captureIntent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                    putExtra(MediaStore.EXTRA_OUTPUT, photoUri)
                    addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                initialIntents.add(captureIntent)
            } catch (_: Exception) {
                pendingCameraFile = null
                pendingCameraUri = null
            }
        }

        val chooserTitle = if (wantsImages) {
            context.getString(R.string.chooser_select_photo)
        } else {
            context.getString(R.string.chooser_select_file)
        }

        val chooserIntent = Intent.createChooser(contentIntent, chooserTitle).apply {
            if (initialIntents.isNotEmpty()) {
                putExtra(Intent.EXTRA_INITIAL_INTENTS, initialIntents.toTypedArray())
            }
        }

        try {
            filePickerLauncher.launch(chooserIntent)
        } catch (_: Exception) {
            pendingFileCallback?.onReceiveValue(null)
            pendingFileCallback = null
        }
    }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        val pending = pendingCameraChooser
        pendingCameraChooser = null
        if (pending != null) {
            launchChooserInternal(pending.callback, pending.params, allowCamera = granted)
        }
    }

    val webCameraPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        val request = pendingWebPermissionRequest
        pendingWebPermissionRequest = null
        if (request != null) {
            if (granted) {
                request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
            } else {
                request.deny()
            }
        }
    }

    val locationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val pending = pendingGeoRequest
        pendingGeoRequest = null
        if (pending != null) {
            val granted = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
                grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
            pending.callback.invoke(pending.origin, granted, false)
        }
    }

    BackHandler(enabled = canGoBack) {
        webViewRef?.goBack()
    }

    DisposableEffect(Unit) {
        onDispose {
            pendingFileCallback?.onReceiveValue(null)
            pendingFileCallback = null
            pendingWebPermissionRequest?.deny()
            pendingWebPermissionRequest = null
            webViewRef?.apply {
                stopLoading()
                destroy()
            }
            webViewRef = null
        }
    }

    Surface(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing),
        color = MaterialTheme.colorScheme.background
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            AnimatedVisibility(visible = showPermissionBanner && !bannerDismissed) {
                PermissionHelperBanner(
                    permanentlyDenied = permanentlyDeniedPermissions,
                    onRequestAgain = {
                        if (permanentlyDeniedPermissions) {
                            openAppSettings(context)
                        } else {
                            val missing = getMissingStartupPermissions()
                            if (missing.isNotEmpty()) {
                                startupPermissionsLauncher.launch(missing)
                            } else {
                                showPermissionBanner = false
                            }
                        }
                    },
                    onDismiss = {
                        bannerDismissed = true
                        showPermissionBanner = false
                    }
                )
            }

            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
            ) {
                AndroidView(
                    modifier = Modifier
                        .fillMaxSize()
                        .testTag("supervision_webview"),
                    factory = { ctx ->
                        WebView(ctx).apply {
                            layoutParams = ViewGroup.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.MATCH_PARENT
                            )

                            settings.apply {
                                javaScriptEnabled = true
                                domStorageEnabled = true
                                databaseEnabled = true
                                setGeolocationEnabled(true)
                                javaScriptCanOpenWindowsAutomatically = true
                                setSupportMultipleWindows(true)
                                allowFileAccess = false
                                allowContentAccess = true
                                mediaPlaybackRequiresUserGesture = false
                                useWideViewPort = true
                                loadWithOverviewMode = true
                                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                                cacheMode = WebSettings.LOAD_DEFAULT
                            }

                            val webViewInstance = this
                            CookieManager.getInstance().apply {
                                setAcceptCookie(true)
                                setAcceptThirdPartyCookies(webViewInstance, true)
                            }

                            val downloadBridge = AndroidDownloadBridge(ctx)
                            addJavascriptInterface(downloadBridge, AndroidDownloadBridge.JS_INTERFACE_NAME)

                            setDownloadListener { url, _, contentDisposition, mimeType, _ ->
                                val suggestedName = URLUtil.guessFileName(url, contentDisposition, mimeType)
                                when {
                                    url.startsWith("blob:", ignoreCase = true) -> {
                                        evaluateJavascript(
                                            AndroidDownloadBridge.buildBlobFetchScript(
                                                blobUrl = url,
                                                suggestedFilename = suggestedName,
                                                mimeType = mimeType.orEmpty()
                                            ),
                                            null
                                        )
                                    }
                                    url.startsWith("data:", ignoreCase = true) -> {
                                        downloadBridge.saveDataUrl(url, suggestedName, mimeType.orEmpty())
                                    }
                                    url.startsWith("https://", ignoreCase = true) ||
                                        url.startsWith("http://", ignoreCase = true) -> {
                                        openExternalUrl(ctx, Uri.parse(url))
                                    }
                                }
                            }

                            webViewClient = object : WebViewClient() {
                                override fun shouldInterceptRequest(
                                    view: WebView?,
                                    request: WebResourceRequest?
                                ): WebResourceResponse? {
                                    return assetServer.shouldInterceptRequest(request)
                                        ?: super.shouldInterceptRequest(view, request)
                                }

                                override fun shouldOverrideUrlLoading(
                                    view: WebView?,
                                    request: WebResourceRequest?
                                ): Boolean {
                                    val uri = request?.url ?: return false
                                    if (assetServer.isLocalHost(uri)) {
                                        return false
                                    }
                                    val scheme = uri.scheme?.lowercase().orEmpty()
                                    if (scheme == "http" || scheme == "https" ||
                                        scheme == "mailto" || scheme == "tel"
                                    ) {
                                        openExternalUrl(ctx, uri)
                                        return true
                                    }
                                    return false
                                }

                                override fun onPageStarted(
                                    view: WebView?,
                                    url: String?,
                                    favicon: Bitmap?
                                ) {
                                    super.onPageStarted(view, url, favicon)
                                    loadError = null
                                    canGoBack = view?.canGoBack() == true
                                }

                                override fun onPageFinished(view: WebView?, url: String?) {
                                    super.onPageFinished(view, url)
                                    initialLoaded = true
                                    canGoBack = view?.canGoBack() == true
                                }

                                override fun onReceivedError(
                                    view: WebView?,
                                    request: WebResourceRequest?,
                                    error: WebResourceError?
                                ) {
                                    super.onReceivedError(view, request, error)
                                    if (request?.isForMainFrame == true) {
                                        initialLoaded = true
                                        loadError = error?.description?.toString()
                                            ?: ctx.getString(R.string.load_error_subtitle)
                                    }
                                }
                            }

                            webChromeClient = object : WebChromeClient() {
                                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                                    progress = newProgress
                                    canGoBack = view?.canGoBack() == true
                                }

                                override fun onPermissionRequest(request: PermissionRequest?) {
                                    if (request == null) return
                                    val origin = request.origin
                                    val wantsVideo = request.resources.contains(
                                        PermissionRequest.RESOURCE_VIDEO_CAPTURE
                                    )
                                    if (!assetServer.isLocalHost(origin) || !wantsVideo) {
                                        request.deny()
                                        return
                                    }

                                    val hasCamera = ContextCompat.checkSelfPermission(
                                        ctx,
                                        Manifest.permission.CAMERA
                                    ) == PackageManager.PERMISSION_GRANTED
                                    if (hasCamera) {
                                        request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                                    } else {
                                        pendingWebPermissionRequest?.deny()
                                        pendingWebPermissionRequest = request
                                        webCameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                                    }
                                }

                                override fun onGeolocationPermissionsShowPrompt(
                                    origin: String?,
                                    callback: GeolocationPermissions.Callback?
                                ) {
                                    if (origin == null || callback == null) return
                                    val hasFine = ContextCompat.checkSelfPermission(
                                        ctx,
                                        Manifest.permission.ACCESS_FINE_LOCATION
                                    ) == PackageManager.PERMISSION_GRANTED
                                    val hasCoarse = ContextCompat.checkSelfPermission(
                                        ctx,
                                        Manifest.permission.ACCESS_COARSE_LOCATION
                                    ) == PackageManager.PERMISSION_GRANTED

                                    if (hasFine || hasCoarse) {
                                        callback.invoke(origin, true, false)
                                    } else {
                                        pendingGeoRequest = PendingGeoRequest(origin, callback)
                                        locationPermissionLauncher.launch(
                                            arrayOf(
                                                Manifest.permission.ACCESS_FINE_LOCATION,
                                                Manifest.permission.ACCESS_COARSE_LOCATION
                                            )
                                        )
                                    }
                                }

                                override fun onShowFileChooser(
                                    webView: WebView?,
                                    filePathCallback: ValueCallback<Array<Uri>>?,
                                    fileChooserParams: FileChooserParams?
                                ): Boolean {
                                    if (filePathCallback == null || fileChooserParams == null) return false

                                    val wantsImages = fileChooserParams.acceptTypes
                                        .any { it.startsWith("image/", ignoreCase = true) }

                                    if (wantsImages) {
                                        val hasCamera = ContextCompat.checkSelfPermission(
                                            ctx,
                                            Manifest.permission.CAMERA
                                        ) == PackageManager.PERMISSION_GRANTED
                                        if (hasCamera) {
                                            launchChooserInternal(
                                                filePathCallback,
                                                fileChooserParams,
                                                allowCamera = true
                                            )
                                        } else {
                                            pendingCameraChooser = PendingFileChooser(
                                                filePathCallback,
                                                fileChooserParams
                                            )
                                            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                                        }
                                    } else {
                                        launchChooserInternal(
                                            filePathCallback,
                                            fileChooserParams,
                                            allowCamera = false
                                        )
                                    }
                                    return true
                                }

                                override fun onCreateWindow(
                                    view: WebView?,
                                    isDialog: Boolean,
                                    isUserGesture: Boolean,
                                    resultMsg: Message?
                                ): Boolean {
                                    val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                                    val tempWebView = WebView(ctx).apply {
                                        webViewClient = object : WebViewClient() {
                                            override fun shouldOverrideUrlLoading(
                                                tempView: WebView?,
                                                request: WebResourceRequest?
                                            ): Boolean {
                                                val uri = request?.url
                                                if (uri != null) {
                                                    if (assetServer.isLocalHost(uri)) {
                                                        view?.loadUrl(uri.toString())
                                                    } else {
                                                        openExternalUrl(ctx, uri)
                                                    }
                                                }
                                                tempView?.destroy()
                                                return true
                                            }
                                        }
                                    }
                                    transport.webView = tempWebView
                                    resultMsg.sendToTarget()
                                    return true
                                }
                            }

                            loadUrl(LocalWebAssetServer.START_URL)
                            webViewRef = this
                        }
                    },
                    update = { view ->
                        canGoBack = view.canGoBack()
                    }
                )

                // Subtle top progress bar while navigating between modules
                if (initialLoaded && progress in 1..99 && loadError == null) {
                    LinearProgressIndicator(
                        progress = { progress / 100f },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(3.dp)
                            .align(Alignment.TopCenter),
                        color = MaterialTheme.colorScheme.primary
                    )
                }

                // Initial branded splash overlay
                androidx.compose.animation.AnimatedVisibility(
                    visible = !initialLoaded,
                    enter = fadeIn(),
                    exit = fadeOut(),
                    modifier = Modifier.fillMaxSize()
                ) {
                    InitialSplashOverlay()
                }

                // Native fallback error card if main frame fails
                if (loadError != null) {
                    LoadErrorOverlay(
                        onRetry = {
                            loadError = null
                            webViewRef?.reload()
                        },
                        onGoHome = {
                            loadError = null
                            webViewRef?.loadUrl(LocalWebAssetServer.START_URL)
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun PermissionHelperBanner(
    permanentlyDenied: Boolean,
    onRequestAgain: () -> Unit,
    onDismiss: () -> Unit
) {
    Surface(
        color = MaterialTheme.colorScheme.primaryContainer,
        contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
        tonalElevation = 2.dp
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Icon(
                imageVector = Icons.Rounded.Security,
                contentDescription = null,
                modifier = Modifier.size(20.dp)
            )
            Text(
                text = stringResource(R.string.permissions_missing_banner),
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.weight(1f)
            )
            TextButton(
                onClick = onRequestAgain,
                modifier = Modifier.testTag("grant_permissions_button")
            ) {
                Text(
                    text = stringResource(
                        if (permanentlyDenied) R.string.action_open_settings
                        else R.string.action_grant_permissions
                    )
                )
            }
            IconButton(
                onClick = onDismiss,
                modifier = Modifier.testTag("dismiss_permissions_banner_button")
            ) {
                Icon(
                    imageVector = Icons.Rounded.Close,
                    contentDescription = stringResource(R.string.cd_dismiss_banner)
                )
            }
        }
    }
}

@Composable
private fun InitialSplashOverlay() {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        contentAlignment = Alignment.Center
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 360.dp)
                .padding(32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Surface(
                shape = RoundedCornerShape(24.dp),
                tonalElevation = 4.dp,
                shadowElevation = 6.dp,
                color = MaterialTheme.colorScheme.surface
            ) {
                Image(
                    painter = painterResource(id = R.drawable.pibrisa_logo),
                    contentDescription = stringResource(R.string.cd_brand_logo),
                    modifier = Modifier
                        .size(104.dp)
                        .padding(12.dp)
                        .clip(RoundedCornerShape(16.dp))
                )
            }
            Spacer(modifier = Modifier.height(20.dp))
            Text(
                text = stringResource(R.string.app_name),
                style = MaterialTheme.typography.headlineSmall,
                color = MaterialTheme.colorScheme.onBackground
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = stringResource(R.string.brand_subtitle),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(modifier = Modifier.height(24.dp))
            CircularProgressIndicator(
                modifier = Modifier.size(32.dp),
                strokeWidth = 3.dp,
                color = MaterialTheme.colorScheme.primary
            )
            Spacer(modifier = Modifier.height(12.dp))
            Text(
                text = stringResource(R.string.loading_module),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center
            )
        }
    }
}

@Composable
private fun LoadErrorOverlay(
    onRetry: () -> Unit,
    onGoHome: () -> Unit
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .padding(24.dp),
        contentAlignment = Alignment.Center
    ) {
        Surface(
            modifier = Modifier.widthIn(max = 420.dp),
            shape = RoundedCornerShape(20.dp),
            tonalElevation = 2.dp,
            color = MaterialTheme.colorScheme.surface
        ) {
            Column(
                modifier = Modifier.padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Icon(
                    imageVector = Icons.Rounded.CloudOff,
                    contentDescription = stringResource(R.string.cd_error_icon),
                    tint = MaterialTheme.colorScheme.error,
                    modifier = Modifier.size(48.dp)
                )
                Spacer(modifier = Modifier.height(16.dp))
                Text(
                    text = stringResource(R.string.load_error_title),
                    style = MaterialTheme.typography.titleMedium,
                    color = MaterialTheme.colorScheme.onSurface,
                    textAlign = TextAlign.Center
                )
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    text = stringResource(R.string.load_error_subtitle),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center
                )
                Spacer(modifier = Modifier.height(24.dp))
                Row(
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedButton(
                        onClick = onGoHome,
                        modifier = Modifier.testTag("error_home_button")
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Home,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.size(6.dp))
                        Text(text = stringResource(R.string.action_home))
                    }
                    Button(
                        onClick = onRetry,
                        modifier = Modifier.testTag("error_retry_button")
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Refresh,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.size(6.dp))
                        Text(text = stringResource(R.string.action_retry))
                    }
                }
            }
        }
    }
}

private fun Context.findActivity(): Activity? {
    var current: Context? = this
    while (current is ContextWrapper) {
        if (current is Activity) return current
        current = current.baseContext
    }
    return null
}

private fun openAppSettings(context: Context) {
    try {
        val intent = Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", context.packageName, null)
        ).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    } catch (_: Exception) {
        // Ignore if settings activity cannot be resolved
    }
}

private fun openExternalUrl(context: Context, uri: Uri) {
    try {
        val intent = Intent(Intent.ACTION_VIEW, uri).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    } catch (_: Exception) {
        // No handler installed for this URI scheme
    }
}
