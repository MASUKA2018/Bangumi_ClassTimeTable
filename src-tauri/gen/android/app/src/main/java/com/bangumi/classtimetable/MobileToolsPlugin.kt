package com.bangumi.classtimetable

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import app.tauri.notification.NOTIFICATION_OBJ_INTENT_KEY
import org.json.JSONObject
import java.io.File

@InvokeArg
class ExportTextArgs {
    lateinit var name: String
    lateinit var text: String
    lateinit var mime: String
}
@InvokeArg
class InstallUpdateArgs { lateinit var expectedVersion: String }
@InvokeArg
class PublishWidgetArgs {
    lateinit var snapshot: String
    lateinit var settled: String
}
@TauriPlugin
class MobileToolsPlugin(private val activity: Activity) : Plugin(activity) {
    private val updater = AndroidUpdater(activity)
    @Command
    fun checkUpdate(invoke: Invoke) = updater.check(invoke)
    @Command
    fun installUpdate(invoke: Invoke) = updater.install(invoke, invoke.parseArgs(InstallUpdateArgs::class.java).expectedVersion)
    @Command
    fun updateStatus(invoke: Invoke) = updater.status(invoke)
    @Command
    fun cancelUpdate(invoke: Invoke) = updater.cancel(invoke)
    @Command
    fun consumeLaunch(invoke: Invoke) {
        val intent = activity.intent
        val raw = intent?.getStringExtra(NOTIFICATION_OBJ_INTENT_KEY)
        val widget = intent?.getIntExtra(ReminderWidget.OPEN_SHOW, 0) ?: 0
        intent?.removeExtra(NOTIFICATION_OBJ_INTENT_KEY)
        intent?.removeExtra(ReminderWidget.OPEN_SHOW)
        // Reopening from the recent apps repeats the last intent; that tap was handled long ago.
        if ((intent?.flags ?: 0) and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return invoke.resolve()
        try {
            val id = if (widget > 0) widget else raw?.let { JSONObject(it).optJSONObject("extra")?.optInt("showId", 0) } ?: 0
            if (id > 0) invoke.resolveObject(id) else invoke.resolve()
        } catch (_: Exception) { invoke.resolve() }
    }
    /** Takes the schedule for the home screen widget and hands over what was marked there. */
    @Command
    fun publishWidget(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(PublishWidgetArgs::class.java)
            val ticks = WidgetStore(activity).publish(args.snapshot, args.settled)
            ReminderWidget.drawAll(activity.applicationContext)
            invoke.resolveObject(ticks.map { mapOf("id" to it.id, "from" to it.from, "to" to it.to) })
        } catch (_: Exception) { invoke.reject("Unable to update the widget") }
    }
    @Command
    fun pinWidget(invoke: Invoke) {
        val manager = AppWidgetManager.getInstance(activity)
        val asked = manager != null && manager.isRequestPinAppWidgetSupported &&
            manager.requestPinAppWidget(ComponentName(activity, ReminderWidget::class.java), null, null)
        invoke.resolveObject(asked)
    }
    @Command
    fun exportText(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(ExportTextArgs::class.java)
            require(args.name.matches(Regex("[A-Za-z0-9_.-]{1,120}")))
            val folder = File(activity.cacheDir, "exports").apply { mkdirs() }
            val file = File(folder, args.name)
            file.writeText(args.text, Charsets.UTF_8)
            folder.listFiles()?.sortedByDescending { it.lastModified() }?.drop(10)?.forEach { it.delete() }
            val uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", file)
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = args.mime
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                clipData = android.content.ClipData.newRawUri(args.name, uri)
            }
            activity.startActivity(Intent.createChooser(intent, args.name))
            invoke.resolve()
        } catch (_: Exception) { invoke.reject("Unable to export file") }
    }
    @Command
    fun reminderSettings(invoke: Invoke) {
        try {
            val intent = if (Build.VERSION.SDK_INT >= 31) Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + activity.packageName))
                else Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
            activity.startActivity(intent)
            invoke.resolve()
        } catch (_: Exception) { invoke.reject("Unable to open reminder settings") }
    }
}
