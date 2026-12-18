package com.parkrater.app.extensions

import android.app.Activity
import android.content.Intent
import android.net.Uri
import androidx.documentfile.provider.DocumentFile
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONObject

class ChromeExtensionModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private var pendingPromise: Promise? = null

    private val activityListener = object : BaseActivityEventListener() {
        override fun onActivityResult(
            activity: Activity?,
            requestCode: Int,
            resultCode: Int,
            data: Intent?,
        ) {
            if (requestCode != PICK_FOLDER_REQUEST) return
            val promise = pendingPromise ?: return
            pendingPromise = null

            if (resultCode != Activity.RESULT_OK || data?.data == null) {
                promise.resolve(null)
                return
            }

            try {
                val uri = data.data!!
                try {
                    reactContext.contentResolver.takePersistableUriPermission(
                        uri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION,
                    )
                } catch (_: Throwable) {
                }
                val parsed = parseExtensionFolder(uri)
                promise.resolve(parsed)
            } catch (e: Exception) {
                promise.reject("E_EXT_PARSE", e.message, e)
            }
        }
    }

    init {
        reactContext.addActivityEventListener(activityListener)
    }

    override fun getName(): String = "ChromeExtensionModule"

    @ReactMethod
    fun pickExtensionFolder(promise: Promise) {
        val activity = currentActivity
        if (activity == null) {
            promise.reject("E_NO_ACTIVITY", "Activité Android introuvable.")
            return
        }
        if (pendingPromise != null) {
            pendingPromise?.reject("E_CANCELLED", "Nouvelle sélection lancée.")
            pendingPromise = null
        }
        pendingPromise = promise
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        activity.startActivityForResult(intent, PICK_FOLDER_REQUEST)
    }

    private fun findNestedFile(root: DocumentFile, relativePath: String): DocumentFile? {
        val parts = relativePath.trim('/').split('/').filter { it.isNotEmpty() && it != "." }
        var current: DocumentFile? = root
        for (part in parts) {
            current = current?.findFile(part) ?: return null
        }
        return current
    }

    private fun readDocumentText(doc: DocumentFile): String {
        reactContext.contentResolver.openInputStream(doc.uri)?.use { stream ->
            return stream.bufferedReader(Charsets.UTF_8).readText()
        }
        return ""
    }

    private fun parseExtensionFolder(treeUri: Uri): com.facebook.react.bridge.WritableMap {
        val root = DocumentFile.fromTreeUri(reactContext, treeUri)
            ?: throw IllegalStateException("Impossible d'accéder au dossier sélectionné.")

        val manifestFile = root.findFile("manifest.json")
            ?: throw IllegalStateException("Fichier manifest.json introuvable dans ce dossier.")

        val manifestJson = JSONObject(readDocumentText(manifestFile))
        val extName = manifestJson.optString("name").ifBlank { root.name ?: "Extension Chrome" }
        val extVersion = manifestJson.optString("version", "1.0")

        val jsBuilder = StringBuilder()
        var jsCount = 0
        var cssCount = 0

        // Load background service_worker (MV3) or background.scripts (MV2) first so
        // chrome.runtime.onMessage listeners are registered before content_scripts run.
        val backgroundObj = manifestJson.optJSONObject("background")
        if (backgroundObj != null) {
            val swPath = backgroundObj.optString("service_worker")
            if (swPath.isNotBlank()) {
                val swDoc = findNestedFile(root, swPath)
                if (swDoc != null && swDoc.isFile) {
                    jsBuilder.append(readDocumentText(swDoc)).append("\n;\n")
                    jsCount++
                }
            }
            val bgScripts = backgroundObj.optJSONArray("scripts")
            if (bgScripts != null) {
                for (b in 0 until bgScripts.length()) {
                    val bgPath = bgScripts.optString(b)
                    val bgDoc = findNestedFile(root, bgPath)
                    if (bgDoc != null && bgDoc.isFile) {
                        jsBuilder.append(readDocumentText(bgDoc)).append("\n;\n")
                        jsCount++
                    }
                }
            }
        }

        val contentScripts = manifestJson.optJSONArray("content_scripts")
        if (contentScripts != null) {
            for (i in 0 until contentScripts.length()) {
                val entry = contentScripts.optJSONObject(i) ?: continue
                val cssArr = entry.optJSONArray("css")
                if (cssArr != null) {
                    for (c in 0 until cssArr.length()) {
                        val cssPath = cssArr.optString(c)
                        val cssDoc = findNestedFile(root, cssPath)
                        if (cssDoc != null && cssDoc.isFile) {
                            val cssText = readDocumentText(cssDoc)
                            val escapedCss = JSONObject.quote(cssText)
                            jsBuilder.append(
                                "(function(){var s=document.createElement('style');s.textContent=" +
                                    escapedCss +
                                    ";(document.head||document.documentElement).appendChild(s);})();\n",
                            )
                            cssCount++
                        }
                    }
                }
                val jsArr = entry.optJSONArray("js")
                if (jsArr != null) {
                    for (j in 0 until jsArr.length()) {
                        val jsPath = jsArr.optString(j)
                        val jsDoc = findNestedFile(root, jsPath)
                        if (jsDoc != null && jsDoc.isFile) {
                            jsBuilder.append(readDocumentText(jsDoc)).append("\n;\n")
                            jsCount++
                        }
                    }
                }
            }
        }

        if (jsCount == 0 && cssCount == 0) {
            throw IllegalStateException("Aucun content_script (.js ou .css) trouvé dans manifest.json.")
        }

        return Arguments.createMap().apply {
            putString("name", "$extName (v$extVersion)")
            putString("version", extVersion)
            putString("jsCode", jsBuilder.toString())
            putInt("jsCount", jsCount)
            putInt("cssCount", cssCount)
        }
    }

    companion object {
        private const val PICK_FOLDER_REQUEST = 7901
    }
}
