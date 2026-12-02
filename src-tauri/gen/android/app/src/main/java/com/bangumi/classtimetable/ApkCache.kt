package com.bangumi.classtimetable
import java.io.File
import java.security.MessageDigest
internal object ApkCache {
    fun matches(file: File, size: Long, hash: String, checkpoint: () -> Unit = {}): Boolean {
        if (!file.isFile || file.length() != size || size !in 1..AndroidReleasePolicy.MAX_APK) return false
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(65536)
            while (true) { checkpoint(); val n = input.read(buffer); if (n < 0) break; digest.update(buffer,0,n) }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }.equals(hash,true)
    }
}
