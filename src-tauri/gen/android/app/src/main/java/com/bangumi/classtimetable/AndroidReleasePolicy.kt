package com.bangumi.classtimetable

/** Pure JVM policy: a newer desktop release must not hide an Android release. */
internal data class AndroidRelease(val tag: String, val draft: Boolean, val preview: Boolean, val assets: Map<String, Long>)
internal object AndroidReleasePolicy {
    const val MAX_APK = 100L * 1024 * 1024
    fun numbers(version: String): List<Int>? {
        if (!version.matches(Regex("[0-9]+\\.[0-9]+\\.[0-9]+"))) return null
        return version.split('.').map { it.toIntOrNull() ?: return null }
    }
    fun compare(a: String, b: String): Int {
        val left = numbers(a) ?: error("更新版本无效")
        val right = numbers(b) ?: error("当前版本无效")
        return left.zip(right).firstOrNull { it.first != it.second }?.let { it.first.compareTo(it.second) } ?: 0
    }
    fun apk(version: String) = "bangumi-timetable-$version-android-arm64-release.apk"
    fun select(releases: List<AndroidRelease>, current: String): AndroidRelease? = releases.filter {
        val version = it.tag.removePrefix("client-v")
        it.tag.startsWith("client-v") && !it.draft && !it.preview && numbers(version) != null &&
            (it.assets[apk(version)] ?: 0) in 1..MAX_APK && it.assets.containsKey("SHA256SUMS.txt") && compare(version,current) > 0
    }.maxWithOrNull { a,b -> compare(a.tag.removePrefix("client-v"), b.tag.removePrefix("client-v")) }
}
