package dev.skribsto.desktop

import android.app.Activity
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat.Type.displayCutout
import androidx.core.view.WindowInsetsCompat.Type.ime
import androidx.core.view.WindowInsetsCompat.Type.systemBars
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    // Edge-to-edge is mandatory at targetSdk 35+: the WebView spans the
    // whole display, so the app header sits under the status bar, side
    // content under the gesture bar — and Android's WebView never
    // reports system bars through env(safe-area-inset-*) (cutouts only).
    // Own the insets here: padding lives on the activity's content view,
    // so it survives every document navigation the WebView performs.
    //
    // Keyboard: while the IME is up the system's own soft-input mode
    // (pan/resize) owns the bottom edge on older devices; only trust the
    // IME inset when the platform actually reports a height (Android 15+
    // stops resizing edge-to-edge windows), otherwise inputs would get a
    // double gap — or worse, none at all on devices that still pan.
    val content: View = findViewById(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(systemBars() or displayCutout())
      val imeVisible = insets.isVisible(ime())
      val imeHeight = insets.getInsets(ime()).bottom
      val bottom =
        when {
          imeVisible && imeHeight > 0 -> imeHeight
          imeVisible -> 0
          else -> bars.bottom
        }
      view.setPadding(bars.left, bars.top, bars.right, bottom)
      insets
    }
    // The first dispatch may have already happened before the listener
    // attached — ask for a fresh one with the current state.
    ViewCompat.requestApplyInsets(content)
  }

  // Injected before the first byte of page JS runs, so the app can drive
  // the system bars whenever its own theme changes (five themes span
  // light and dark; the bars must follow the app, not the system).
  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(StatusBarBridge(this), "SkribstoAndroid")
  }
}

/**
 * Mirrors the web theme onto the status/navigation bars: the window
 * background becomes the theme's surface (the strip behind the
 * transparent system bars), and icon polarity flips so contrast holds
 * for the light themes (Light, Sepia, E-ink) and the dark ones (Night,
 * Nord). Runs on the UI thread — JavascriptInterface calls arrive on a
 * bridge thread.
 */
class StatusBarBridge(private val activity: Activity) {
  @JavascriptInterface
  fun setStatusBarStyle(light: Boolean, background: String) {
    activity.runOnUiThread {
      val window = activity.window
      if (background.isNotEmpty()) {
        try {
          val color = Color.parseColor(background)
          window.setBackgroundDrawable(ColorDrawable(color))
          @Suppress("DEPRECATION")
          window.statusBarColor = color
          @Suppress("DEPRECATION")
          window.navigationBarColor = color
        } catch (_: IllegalArgumentException) {
          // Unknown colour format: keep the theme default rather than crash.
        }
      }
      WindowInsetsControllerCompat(window, window.decorView).apply {
        isAppearanceLightStatusBars = light
        isAppearanceLightNavigationBars = light
      }
    }
  }
}
