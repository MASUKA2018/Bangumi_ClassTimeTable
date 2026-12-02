package com.bangumi.classtimetable

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.net.URL
import java.net.HttpURLConnection
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

/** Only published releases of our repository; JS cannot provide a package URL. */
class AndroidUpdater(private val activity: Activity) {
    companion object {
        private const val REPO = "MASUKA2018/Bangumi_ClassTimeTable"
        private const val MAX_APK = AndroidReleasePolicy.MAX_APK
        private val busy = AtomicBoolean(false)
    }
    @Volatile private var progress = JSObject().put("stage","idle").put("downloaded",0).put("total",0)
    private val cancelled = AtomicBoolean(false)
    @Volatile private var activeConnection: HttpURLConnection? = null
    private fun checkpoint() { check(!cancelled.get()) { "更新已取消" } }
    private fun stage(name: String, downloaded: Long = 0, total: Long = 0) {
        progress = JSObject().put("stage",name).put("downloaded",downloaded).put("total",total)
    }
    fun status(invoke: Invoke) { invoke.resolve(progress) }
    fun cancel(invoke: Invoke) {
        if (busy.get()) { cancelled.set(true); val connection = activeConnection; Thread { connection?.disconnect() }.start() }
        invoke.resolve()
    }
    private fun connection(url: String, cancellable: Boolean = false): HttpURLConnection {
        var current = URL(url)
        repeat(6) {
            if (cancellable) checkpoint()
            require(current.protocol == "https" && current.host in setOf("api.github.com", "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com")) { "更新下载地址不受支持" }
            val c = (current.openConnection() as HttpURLConnection).apply {
                connectTimeout = 30000; readTimeout = 60000; instanceFollowRedirects = false
                setRequestProperty("User-Agent", "Bangumi-Timetable-Android")
                setRequestProperty("Cache-Control", "no-cache")
            }
            if (cancellable) activeConnection = c
            if (c.responseCode in listOf(301,302,303,307,308)) {
                val next = c.getHeaderField("Location") ?: error("下载重定向无效")
                current = URL(current, next); c.disconnect()
            } else {
                if (c.responseCode != 200) { val status = c.responseCode; c.disconnect(); error("更新请求失败：HTTP $status，请稍后重试") }
                return c
            }
        }
        error("下载重定向过多")
    }
    private fun text(url: String, cancellable: Boolean = false): String {
        val c = connection(url,cancellable)
        try { return c.inputStream.use { input ->
            val out = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (true) {
                if (cancellable) checkpoint()
                val n = input.read(buffer); if (n < 0) break
                require(out.size() + n <= 1024 * 1024) { "更新清单过大" }; out.write(buffer,0,n)
            }
            out.toString("UTF-8")
        } } finally { c.disconnect() }
    }
    @Suppress("DEPRECATION")
    private fun installed() = activity.packageManager.getPackageInfo(activity.packageName, PackageManager.GET_SIGNATURES)
    private fun release(cancellable: Boolean = false): JSONObject? {
        val documents = mutableMapOf<String, JSONObject>()
        val candidates = mutableListOf<AndroidRelease>()
        // Paginate a bounded history instead of treating a desktop-only latest as current.
        for (page in 1..3) {
            val list = JSONArray(text("https://api.github.com/repos/$REPO/releases?per_page=30&page=$page",cancellable))
            for (i in 0 until list.length()) {
                val doc = list.getJSONObject(i)
                val tag = doc.optString("tag_name")
                val assets = doc.optJSONArray("assets") ?: continue
                val files = (0 until assets.length()).associate {
                    val asset = assets.getJSONObject(it); asset.optString("name") to asset.optLong("size")
                }
                candidates.add(AndroidRelease(tag,doc.optBoolean("draft"),doc.optBoolean("prerelease"),files))
                documents[tag] = doc
            }
            if (list.length() < 30) break
        }
        val selected = AndroidReleasePolicy.select(candidates,installed().versionName ?: "0.0.0") ?: return null
        val version = selected.tag.removePrefix("client-v")
        val doc = documents.getValue(selected.tag)
        val file = AndroidReleasePolicy.apk(version)
        return JSONObject().put("version",version).put("body",doc.optString("body"))
            .put("date",doc.optString("published_at")).put("size",selected.assets.getValue(file)).put("file",file)
    }
    fun check(invoke: Invoke) {
        Thread {
            try {
                val r = release()
                if (r == null) invoke.resolve() else invoke.resolve(JSObject().put("version",r.getString("version")).put("body",r.getString("body")).put("date",r.getString("date")) )
            } catch (e: Exception) { invoke.reject(e.message ?: "检查更新失败") }
        }.start()
    }
    @Suppress("DEPRECATION")
    private fun verifyApk(file: File, version: String) {
        val pm = activity.packageManager
        val archive = pm.getPackageArchiveInfo(file.absolutePath, PackageManager.GET_SIGNATURES) ?: error("安装包无效")
        val local = installed()
        require(archive.packageName == activity.packageName && archive.versionName == version) { "安装包名称或版本不匹配" }
        val code = if (Build.VERSION.SDK_INT >= 28) archive.longVersionCode else archive.versionCode.toLong()
        val localCode = if (Build.VERSION.SDK_INT >= 28) local.longVersionCode else local.versionCode.toLong()
        require(code > localCode) { "安装包版本不是更新版本" }
        fun certs(info: android.content.pm.PackageInfo) = info.signatures?.map { it.toCharsString() }?.toSet()
        val expected = certs(local)
        require(!expected.isNullOrEmpty() && certs(archive) == expected) { "安装包签名与当前应用不一致" }
    }
    fun install(invoke: Invoke, expectedVersion: String) {
        if (!busy.compareAndSet(false,true)) { invoke.reject("更新已经在进行"); return }
        cancelled.set(false)
        stage("checking")
        Thread {
            var partial: File? = null
            try {
                val r = release(true) ?: error("没有可安装的安卓更新，请重新检查")
                val version = r.getString("version")
                require(version == expectedVersion) { "更新版本已变化，请重新检查" }
                checkpoint()
                if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
                    activity.runOnUiThread {
                        try {
                            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName)))
                            invoke.resolveObject("permission-required")
                        } catch (_: Exception) { invoke.reject("无法打开安装权限设置，请从下载页面手动安装") }
                    }
                    return@Thread
                }
                val root = "https://github.com/$REPO/releases/download/client-v$version/"
                val name = r.getString("file")
                val hashes = text(root + "SHA256SUMS.txt",true).lineSequence().map { it.trim().split(Regex("\\s+"),limit=2) }
                val hash = hashes.firstOrNull { it.size == 2 && it[1] == name }?.get(0) ?: error("发布包缺少校验值")
                require(hash.matches(Regex("[0-9a-fA-F]{64}")))
                val folder = File(activity.cacheDir,"updates").apply { mkdirs() }
                val apk = File(folder,"update-$version.apk")
                folder.listFiles()?.filter { it != apk }?.forEach { it.delete() }
                val total = r.getLong("size")
                if (ApkCache.matches(apk,total,hash,::checkpoint)) {
                    stage("verifying",total,total)
                    verifyApk(apk,version)
                } else {
                    apk.delete()
                    stage("downloading",0,total)
                    val file = File(folder,"update.apk.part"); partial = file
                    val digest = MessageDigest.getInstance("SHA-256")
                    val c = connection(root + name + "?download=1",true)
                    var size = 0L
                    var reportedAt = 0L
                    try { c.inputStream.use { input -> file.outputStream().use { output ->
                        val buffer = ByteArray(65536)
                        while (true) {
                            checkpoint()
                            val count = input.read(buffer); if (count < 0) break
                            size += count; require(size <= MAX_APK && size <= r.getLong("size")) { "安装包大小异常" }
                            digest.update(buffer,0,count); output.write(buffer,0,count)
                            val at = android.os.SystemClock.elapsedRealtime()
                            if (at - reportedAt >= 250 || size == total) { stage("downloading",size,total); reportedAt = at }
                        }
                    } } } finally { c.disconnect() }
                    val actual = digest.digest().joinToString("") { "%02x".format(it) }
                    require(size == r.getLong("size") && actual.equals(hash,true)) { "安装包校验失败，请重试下载" }
                    checkpoint(); stage("verifying",size,total)
                    verifyApk(file,version)
                    require(file.renameTo(apk)); partial = null
                }
                checkpoint(); stage("installing",total,total)
                activity.runOnUiThread {
                    try {
                        checkpoint()
                        val uri = FileProvider.getUriForFile(activity,activity.packageName + ".fileprovider",apk)
                        activity.startActivity(Intent(Intent.ACTION_VIEW).apply {
                            setDataAndType(uri,"application/vnd.android.package-archive")
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            clipData = android.content.ClipData.newRawUri("update.apk",uri)
                        })
                        invoke.resolveObject("installer-opened")
                    } catch (_: Exception) { invoke.reject("无法启动系统安装器，请从下载页面手动安装") }
                }
            } catch (e: Exception) { invoke.reject(e.message ?: "下载更新失败") }
            finally { partial?.delete(); activeConnection = null; busy.set(false) }
        }.start()
    }
}
