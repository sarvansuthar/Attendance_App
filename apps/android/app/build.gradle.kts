plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// The application remains buildable without project-specific Firebase config.
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}

android {
    namespace = "com.example.attendance"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.example.attendance"
        minSdk = 24
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        val apiBase = providers.gradleProperty("ATTENDANCE_API_BASE_URL").orElse("").get()
            .replace("\\", "\\\\").replace("\"", "\\\"")
        buildConfigField("String", "API_BASE_URL", "\"$apiBase\"")
    }

    // An optional local CA can be included in debug builds for HTTPS testing
    // against a development server. Release builds never include it.
    providers.gradleProperty("ATTENDANCE_ANDROID_DEBUG_CONFIG").orNull?.let { path ->
        val config = file(path)
        require(config.resolve("AndroidManifest.xml").isFile && config.resolve("res").isDirectory) {
            "ATTENDANCE_ANDROID_DEBUG_CONFIG must contain an AndroidManifest.xml and res directory"
        }
        sourceSets.getByName("debug").apply {
            manifest.srcFile(config.resolve("AndroidManifest.xml"))
            res.srcDir(config.resolve("res"))
        }
    }

    buildFeatures { compose = true; buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.09.00"))
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui-tooling-preview")
    debugImplementation("androidx.compose.ui:ui-tooling")
    implementation(platform("com.google.firebase:firebase-bom:35.3.0"))
    implementation("com.google.firebase:firebase-auth")
    implementation("com.google.android.gms:play-services-code-scanner:16.1.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.10.2")
}
