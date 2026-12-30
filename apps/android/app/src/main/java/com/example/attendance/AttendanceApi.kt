package com.example.attendance

import com.google.firebase.auth.FirebaseAuth
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class AttendanceApiException(val status: Int, message: String, val until: String? = null) : Exception(message)

class AttendanceApi(private val auth: FirebaseAuth, private val store: SessionStore) {
    suspend fun request(path: String, method: String = "GET", body: JSONObject? = null, device: Boolean = false): JSONObject {
        val base = BuildConfig.API_BASE_URL.trimEnd('/')
        require(base.startsWith("https://")) { "Configure an HTTPS API address before signing in." }
        val idToken = auth.currentUser?.getIdToken(false)?.await()?.token ?: throw IllegalStateException("Sign in again.")
        return withContext(Dispatchers.IO) {
            val connection = URL("$base/v1$path").openConnection() as HttpURLConnection
            try {
                connection.requestMethod = method
                connection.connectTimeout = 15_000
                connection.readTimeout = 15_000
                connection.instanceFollowRedirects = false
                connection.setRequestProperty("Authorization", "Bearer $idToken")
                if (device) connection.setRequestProperty("X-Device-Session", store.token() ?: throw IllegalStateException("Student session is missing."))
                if (body != null) {
                    connection.doOutput = true
                    connection.setRequestProperty("Content-Type", "application/json")
                    connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
                }
                val status = connection.responseCode
                val raw = (if (status in 200..299) connection.inputStream else connection.errorStream)?.bufferedReader()?.use { it.readText() }.orEmpty()
                val json = runCatching { JSONObject(raw) }.getOrDefault(JSONObject())
                if (status !in 200..299) throw AttendanceApiException(status, json.optString("error", "The request could not be completed."), json.optString("until").takeIf { it.isNotBlank() })
                json
            } finally {
                connection.disconnect()
            }
        }
    }
}
