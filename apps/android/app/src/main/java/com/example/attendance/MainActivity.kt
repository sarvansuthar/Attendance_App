package com.example.attendance

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import com.google.mlkit.vision.barcode.common.Barcode
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { AttendanceApp() }
    }
}

private enum class Screen { Loading, Unavailable, Login, SignUp, Verify, Dashboard, Error }
private data class StudentProfile(val name: String, val email: String, val blockedUntil: String?)
private data class AttendanceEntry(val id: String, val courseId: String, val course: String, val date: String)

private fun parseUtc(value: String?): Long = try {
    if (value == null) 0L else SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        .apply { timeZone = TimeZone.getTimeZone("UTC") }.parse(value)?.time ?: 0L
} catch (_: Exception) { 0L }

@Composable
private fun AttendanceApp() {
    val context = LocalContext.current
    val auth = remember { if (FirebaseApp.getApps(context).isEmpty()) null else FirebaseAuth.getInstance() }
    val store = remember { SessionStore(context.applicationContext) }
    val api = remember(auth) { auth?.let { AttendanceApi(it, store) } }
    val scope = rememberCoroutineScope()
    var screen by remember { mutableStateOf(Screen.Loading) }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var whatsapp by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var challengeId by remember { mutableStateOf("") }
    var verified by remember { mutableStateOf(false) }
    var resendAt by remember { mutableLongStateOf(0L) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    var profile by remember { mutableStateOf<StudentProfile?>(null) }
    var history by remember { mutableStateOf<List<AttendanceEntry>>(emptyList()) }

    suspend fun loadStudent() {
        val client = api ?: throw IllegalStateException("The app is not configured yet.")
        if (store.token() != null) {
            try { client.request("/student/me", device = true) }
            catch (error: AttendanceApiException) {
                if (error.status == 401) store.clearToken() else throw error
            }
        }
        if (store.token() == null) {
            try {
                val opened = client.request("/student/device-sessions", "POST", JSONObject().put("deviceId", store.deviceId()).put("client", "android"))
                store.saveToken(opened.getString("token"))
                if (opened.optBoolean("newDevice")) message = "A sign-in from a new device was detected."
            } catch (error: AttendanceApiException) {
                if (error.status == 404) { screen = Screen.Verify; return } else throw error
            }
        }
        val student = client.request("/student/me", device = true).getJSONObject("student")
        profile = StudentProfile(student.getString("name"), student.getString("email"), if (student.isNull("logoutBlockedUntil")) null else student.optString("logoutBlockedUntil"))
        val data = client.request("/student/history", device = true).getJSONArray("history")
        history = (0 until data.length()).map { index ->
            val item = data.getJSONObject(index)
            val session = item.getJSONObject("session")
            val course = session.getJSONObject("course")
            AttendanceEntry(item.getString("id"), course.getString("id"), course.getString("name"), session.getString("attendanceDate").take(10))
        }
        screen = Screen.Dashboard
    }

    fun runAction(action: suspend () -> Unit) {
        if (busy) return
        scope.launch {
            busy = true
            message = ""
            try { action() }
            catch (error: AttendanceApiException) {
                if (error.until != null) profile = profile?.copy(blockedUntil = error.until)
                message = error.message ?: "The request could not be completed."
            }
            catch (_: Exception) { message = "The request could not be completed. Please try again." }
            finally { busy = false }
        }
    }

    LaunchedEffect(Unit) {
        if (auth == null || api == null || BuildConfig.API_BASE_URL.isBlank()) screen = Screen.Unavailable
        else if (auth.currentUser == null) screen = Screen.Login
        else {
            try { loadStudent() } catch (_: Exception) { screen = Screen.Error; message = "Could not load your account." }
        }
    }
    LaunchedEffect(Unit) { while (true) { delay(1_000); now = System.currentTimeMillis() } }

    MaterialTheme {
        Surface(modifier = Modifier.fillMaxSize()) {
            Column(
                modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text("Attendance", style = MaterialTheme.typography.headlineMedium)
                when (screen) {
                    Screen.Loading -> Text("Loading portal…")
                    Screen.Unavailable -> Text("Student sign-in is not available until the app is configured.")
                    Screen.Login, Screen.SignUp -> {
                        Text(if (screen == Screen.SignUp) "Create student account" else "Student sign in", style = MaterialTheme.typography.titleLarge)
                        if (screen == Screen.SignUp) {
                            OutlinedTextField(name, { name = it }, label = { Text("Full name") }, modifier = Modifier.fillMaxWidth())
                            OutlinedTextField(whatsapp, { whatsapp = it }, label = { Text("WhatsApp mobile number") }, modifier = Modifier.fillMaxWidth())
                        }
                        OutlinedTextField(email, { email = it }, label = { Text("Institute email") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                        OutlinedTextField(password, { password = it }, label = { Text("Password") }, modifier = Modifier.fillMaxWidth(), singleLine = true, visualTransformation = PasswordVisualTransformation())
                        Button(enabled = !busy, onClick = {
                            runAction {
                                val firebase = auth ?: throw IllegalStateException()
                                if (screen == Screen.SignUp) {
                                    require(Regex("^[^@\\s]+@iitrpr\\.ac\\.in$", RegexOption.IGNORE_CASE).matches(email.trim())) { "Use your institute email." }
                                    firebase.createUserWithEmailAndPassword(email.trim(), password).await()
                                } else firebase.signInWithEmailAndPassword(email.trim(), password).await()
                                password = ""
                                loadStudent()
                            }
                        }) { Text(if (screen == Screen.SignUp) "Create account" else "Sign in") }
                        TextButton(onClick = { screen = if (screen == Screen.Login) Screen.SignUp else Screen.Login; message = "" }) {
                            Text(if (screen == Screen.Login) "Create an account" else "Already registered? Sign in")
                        }
                    }
                    Screen.Verify -> {
                        Text("Verify ${auth?.currentUser?.email.orEmpty()}", style = MaterialTheme.typography.titleLarge)
                        val wait = ((resendAt - now).coerceAtLeast(0L) + 999L) / 1_000L
                        TextButton(enabled = !busy && wait == 0L, onClick = {
                            runAction {
                                val result = api!!.request("/registration/otp", "POST")
                                challengeId = result.getString("challengeId"); verified = false; code = ""; resendAt = System.currentTimeMillis() + 60_000L
                                message = "A verification code was sent to your institute email."
                            }
                        }) { Text(if (wait > 0L) "Resend code in ${wait}s" else if (challengeId.isEmpty()) "Send verification code" else "Resend verification code") }
                        OutlinedTextField(name, { name = it }, label = { Text("Full name") }, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(whatsapp, { whatsapp = it }, label = { Text("WhatsApp mobile number") }, modifier = Modifier.fillMaxWidth())
                        if (!verified) OutlinedTextField(code, { code = it.take(6) }, label = { Text("Six-digit code") }, modifier = Modifier.fillMaxWidth())
                        Button(enabled = !busy && (verified || challengeId.isNotEmpty()), onClick = {
                            runAction {
                                if (!verified) {
                                    api!!.request("/registration/verify", "POST", JSONObject().put("challengeId", challengeId).put("code", code))
                                    verified = true
                                }
                                api!!.request("/registration/complete", "POST", JSONObject().put("name", name).put("whatsappNumber", whatsapp))
                                loadStudent()
                                message = "Your student account is ready."
                            }
                        }) { Text(if (verified) "Complete registration" else "Verify and continue") }
                        TextButton(onClick = { auth?.signOut(); screen = Screen.Login }) { Text("Use another account") }
                    }
                    Screen.Dashboard -> {
                        val current = profile
                        Text("Welcome, ${current?.name.orEmpty()}", style = MaterialTheme.typography.titleLarge)
                        Text(current?.email.orEmpty())
                        Text("Published sessions attended: ${history.size}")
                        Text("Attendance by course", style = MaterialTheme.typography.titleMedium)
                        history.groupBy { it.courseId }.values.forEach { entries ->
                            Text("${entries.first().course}  ·  ${entries.size} present")
                        }
                        Button(enabled = !busy, onClick = {
                            runAction {
                                val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).enableAutoZoom().build()
                                val scanner = GmsBarcodeScanning.getClient(context, options)
                                val token = scanner.startScan().await().rawValue ?: throw IllegalStateException("Invalid QR code")
                                val result = api!!.request("/student/attendance", "POST", JSONObject().put("token", token), device = true).getJSONObject("attendance")
                                profile = profile?.copy(blockedUntil = result.getString("logoutBlockedUntil"))
                                message = "Attendance marked successfully."
                            }
                        }) { Text("Scan attendance QR") }
                        Text("Attendance history", style = MaterialTheme.typography.titleMedium)
                        if (history.isEmpty()) Text("No published attendance yet.")
                        history.forEach { Text("${it.date}  ·  ${it.course}  ·  Present") }
                        TextButton(enabled = !busy, onClick = { runAction { loadStudent() } }) { Text("Refresh") }
                        val remaining = ((parseUtc(current?.blockedUntil) - now).coerceAtLeast(0L) + 999L) / 1_000L
                        Button(enabled = !busy && remaining == 0L, onClick = {
                            runAction {
                                api!!.request("/student/logout", "POST", device = true)
                                store.clearToken(); auth?.signOut(); profile = null; history = emptyList(); screen = Screen.Login
                            }
                        }) { Text(if (remaining > 0L) "Logout in ${remaining / 60}:${(remaining % 60).toString().padStart(2, '0')}" else "Log out") }
                    }
                    Screen.Error -> TextButton(enabled = !busy, onClick = { runAction { loadStudent() } }) { Text("Try again") }
                }
                if (message.isNotEmpty()) Text(message, color = MaterialTheme.colorScheme.primary)
            }
        }
    }
}
