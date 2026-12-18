package com.parkrater.app

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactNativeHost
import com.facebook.react.ReactPackage
import com.facebook.react.defaults.DefaultReactNativeHost
import com.facebook.soloader.SoLoader
import com.parkrater.app.update.UpdatePackage
import com.parkrater.app.notifications.BoosterNotificationPackage
import com.parkrater.app.extensions.ChromeExtensionPackage
import com.parkrater.app.discord.DiscordRpcPackage

class MainApplication : Application(), ReactApplication {

    override val reactNativeHost: ReactNativeHost by lazy {
        object : DefaultReactNativeHost(this) {
            override fun getPackages(): List<ReactPackage> =
                PackageList(this).packages.apply {
                    add(UpdatePackage())
                    add(BoosterNotificationPackage())
                    add(ChromeExtensionPackage())
                    add(DiscordRpcPackage())
                }

            override fun getJSMainModuleName(): String = "index"

            override fun getUseDeveloperSupport(): Boolean = BuildConfig.DEBUG

            override val isNewArchEnabled: Boolean = false
            override val isHermesEnabled: Boolean = true
        }
    }

    override fun onCreate() {
        super.onCreate()
        try {
            System.loadLibrary("react_featureflagsjni")
        } catch (_: Throwable) {
        }
        SoLoader.init(this, false)
    }
}
