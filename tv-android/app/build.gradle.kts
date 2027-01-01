plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "cn.clubspace.tv"
    compileSdk = 34

    defaultConfig {
        applicationId = "cn.clubspace.tv"
        // 降到 19：微鲸 W50A 这类 YunOS 电视实际 API 可能低于 21，也能安装运行
        minSdk = 19
        targetSdk = 34
        versionCode = 12
        versionName = "2.4.4"
    }

    signingConfigs {
        create("release") {
            storeFile = file("../keystore/wl-tv.jks")
            storePassword = "wlclub-tv"
            keyAlias = "wl-tv"
            keyPassword = "wlclub-tv"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        debug {
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    // ExoPlayer：fMP4（B 站在线音源）的索引与精准 seek 在这台老电视上比系统 MediaPlayer 靠谱
    implementation("androidx.media3:media3-exoplayer:1.2.1")
}
