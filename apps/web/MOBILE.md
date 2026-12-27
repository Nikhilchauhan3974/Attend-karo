# Attend Kro — Android (Capacitor) Mobile Blueprint

## 1. One-time Android platform setup

```bash
cd apps/web
npx cap add android        # creates android/ (Gradle project)
npx cap sync android       # copies the web build into android/
npx cap open android       # opens in Android Studio (needs Android SDK + JDK 17)
```

Prereqs: Android Studio + SDK 34, JDK 17. The project is configured in
`capacitor.config.ts` (appId `in.kluniversity.attendkro`).

## 2. Build the debug APK

```bash
npm run cap:apk
# = npm run build && npx cap sync android && cd android && gradlew.bat assembleDebug
```

APK lands at `apps/web/android/app/build/outputs/apk/debug/app-debug.apk`.

## 3. What the APK ships with

- **WebView app** — the full offline-first PWA bundle (service worker,
  IndexedDB encrypted cache, manifest) inside a native shell.
- **Encrypted local storage** — all snapshots are AES-GCM encrypted with a
  key derived from the app origin (see `src/storage.ts`). Nothing is ever
  written to a server; the APK has no network write path for credentials.
- **Native notification hooks** — `@capacitor/local-notifications` wired in
  `src/native.ts` for "Next Class" reminders (one-shot, 10-min lead).
- **Installability** — same web app remains installable via PWA
  "Add to Home Screen" on Chromium-based Android browsers.

## 4. Android Home Screen Widget blueprint (Next Class + Overall %)

The widget is a **static-data** surface: it cannot run the React bundle, so
the app writes plain text/JSON to a shared location and the widget reads it.

```
┌ Attend Kro app (foreground)                    ┌ AppWidgetProvider
│                                                 │
│  1. Compute next class + overall % (core lib)   │  onUpdate()
│  2. RemoteViewsService or setAppWidgetProperties│  → buildRemoteViews()
│     (API 33+) with a RemoteAppWidgetStorage     │
│  3. System renders the widget                    │
```

### 4.1 Layout — `android/app/src/main/res/layout/widget_attkro.xml`

```xml
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:background="#0f172a"
    android:padding="12dp">
  <TextView android:id="@+id/wg_pct"
      android:layout_width="wrap_content"
      android:layout_height="wrap_content"
      android:text="—"
      android:textColor="#60a5fa"
      android:textSize="26sp"
      android:textStyle="bold"/>
  <TextView android:id="@+id/wg_next"
      android:layout_width="match_parent"
      android:layout_height="wrap_content"
      android:text="Mon 09:00 · CS302 DSA II → B-204"
      android:textColor="#e2e8f0"
      android:textSize="12sp"
      android:maxLines="2"/>
</LinearLayout>
```

### 4.2 Widget provider — `WidgetAttKro.kt`

```kotlin
class WidgetAttKro : AppWidgetProvider() {
  override fun onUpdate(
    context: Context, mgr: AppWidgetManager, ids: IntArray
  ) {
    val data = readSharedPrefs(context)          // written by the app
    ids.forEach { id ->
      val views = RemoteViews(context.packageName, R.layout.widget_attkro)
      views.setTextViewText(R.id.wg_pct, "${data.overallPct}%")
      views.setTextViewText(R.id.wg_next, data.nextClass)
      mgr.updateAppWidget(id, views)
    }
  }
}
```

### 4.3 Bridge from the React app to the widget

```ts
// src/widget.ts (Capacitor plugin or SharedPreferences via Capacitor File)
await File.writeFile({ path: 'attkro-widget.json', data: JSON.stringify({
  overallPct, nextClass, updatedAt,
})});
// then: LocalNotifications / a plugin call to AppWidgetManager.notifyAppWidgetViewDataChanged()
```

### 4.4 Refresh cadence

- App foreground → widget (immediate, `notifyAppWidgetViewDataChanged`).
- Widget → app: at most once per 30 min (Android limit on `updatePeriodMillis`
  = 1800000). The "Next Class" line is recomputed against the local
  timetable cache, so it stays correct across the day without any sync.

### 4.5 `res/xml/widget_attkro_info.xml`

```xml
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:minWidth="180dp" android:minHeight="40dp"
    android:updatePeriodMillis="1800000"
    android:initialLayout="@layout/widget_attkro"
    android:resizeMode="horizontal"
    android:widgetCategory="home_screen"/>
```

Register in `AndroidManifest.xml`:

```xml
<receiver android:name=".WidgetAttKro" android:exported="false">
  <intent-filter><action android:name="android.appwidget.action.APPWIDGET_UPDATE"/></intent-filter>
  <meta-data android:name="android.appwidget.provider"
      android:resource="@xml/widget_attkro_info"/>
</receiver>
```

> The widget is a documented blueprint: it uses only public Android APIs
> (RemoteViews + SharedPreferences/FileStore), so it adds **zero** network
> or credential surface to the APK.
