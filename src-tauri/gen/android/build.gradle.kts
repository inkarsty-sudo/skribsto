buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        classpath("com.android.tools.build:gradle:9.5.3")
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.4.21")
        // Dependabot floors for advisories AGP pulls in transitively and
        // cannot bump itself (build-time only; never packaged in the APK):
        // GHSA-9pwp-9qqc-pr26 (critical) / GHSA-qp49-qgx5-5m26 (high) /
        // GHSA-wg6q-6289-32hp (moderate) — fixed in 1.85.
        constraints {
            classpath("org.bouncycastle:bcprov-jdk18on:1.85")
            classpath("org.bouncycastle:bcpkix-jdk18on:1.85")
        }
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

