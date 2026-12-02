package com.bangumi.classtimetable
import org.junit.Test
import org.junit.Assert.*
import java.nio.file.Files
import java.security.MessageDigest

class AndroidUpdatePolicyTest {
    private fun release(v:String, android:Boolean=true, draft:Boolean=false, preview:Boolean=false) = AndroidRelease("client-v$v",draft,preview,
        if(android) mapOf(AndroidReleasePolicy.apk(v) to 100L,"SHA256SUMS.txt" to 100L) else mapOf("windows.exe" to 100L))
    @Test fun desktopLatestDoesNotHideNewerAndroidRelease() {
        val releases=listOf(release("0.6.9",false),release("0.6.8"),release("0.6.7",false),release("0.6.6"))
        assertEquals("client-v0.6.8",AndroidReleasePolicy.select(releases,"0.6.6")?.tag)
        assertNull(AndroidReleasePolicy.select(releases,"0.6.8"))
    }
    @Test fun skipsPreviewsDraftsForeignTagsAndUnverifiablePackages() {
        val noHash=release("1.0.0").copy(assets=mapOf(AndroidReleasePolicy.apk("1.0.0") to 10L))
        val invalid=release("9999999999999999999.0.0")
        val releases=listOf(release("2.0.0",draft=true),release("3.0.0",preview=true),noHash,invalid,release("0.6.10"),release("0.6.9"))
        assertEquals("client-v0.6.10",AndroidReleasePolicy.select(releases,"0.6.6")?.tag)
        assertTrue(AndroidReleasePolicy.compare("0.10.0","0.9.99")>0)
    }
    @Test fun reusesOnlyCompleteHashVerifiedFilesAndSupportsCancellationDuringVerification() {
        val file=Files.createTempFile("apk-cache-test",".apk").toFile()
        try {
            val data=ByteArray(200000){42};file.writeBytes(data)
            val hash=MessageDigest.getInstance("SHA-256").digest(data).joinToString(""){"%02x".format(it)}
            assertTrue(ApkCache.matches(file,data.size.toLong(),hash))
            assertFalse(ApkCache.matches(file,data.size+1L,hash))
            file.writeBytes(ByteArray(data.size){43});assertFalse(ApkCache.matches(file,data.size.toLong(),hash))
            var cancelled=false
            try { ApkCache.matches(file,data.size.toLong(),hash){throw IllegalStateException("cancelled")} } catch (_:IllegalStateException){cancelled=true}
            assertTrue(cancelled)
        } finally {file.delete()}
    }
}
