buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        classpath("com.android.tools.build:gradle:9.5.3")
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.4.21")
        // AGP pins BouncyCastle at 1.80.2, which carries
        // GHSA-9pwp-9qqc-pr26 (critical), GHSA-qp49-qgx5-5m26 (high)
        // and GHSA-wg6q-6289-32hp (moderate) — build-time only, never
        // packaged in the APK. Dependabot cannot bump what no manifest
        // declares, so these are direct entries at the fixed version:
        // Gradle conflict resolution keeps the highest (same effect as
        // a constraint) while the alert evaluator can finally see them.
        classpath("org.bouncycastle:bcprov-jdk18on:1.85")
        classpath("org.bouncycastle:bcpkix-jdk18on:1.85")
    }
}

allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

tasks.register("clean").configure {
    delete("build")
}

