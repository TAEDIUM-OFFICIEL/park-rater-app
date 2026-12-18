#include <jni.h>
#include <android/log.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "cdiscord.h"

#define TAG "ParkRaterDiscordBridge"
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)

static JavaVM* g_jvm = NULL;
static jclass g_bridge_cls = NULL;
static jmethodID g_on_status_changed = NULL;
static jmethodID g_on_token_result = NULL;
static jmethodID g_on_connect_token_result = NULL;
static jmethodID g_on_token_expired = NULL;
static jmethodID g_on_presence_result = NULL;
static jmethodID g_on_sdk_log = NULL;

static Discord_Client g_client;
static int g_client_initialized = 0;
static uint64_t g_current_app_id = 0;
static char* g_last_access_token = NULL;

typedef struct {
    uint64_t app_id;
    char* verifier;
} AuthRequestCtx;

static void free_auth_ctx(void* ptr) {
    if (!ptr) return;
    AuthRequestCtx* ctx = (AuthRequestCtx*)ptr;
    free(ctx->verifier);
    free(ctx);
}

static JNIEnv* get_env(int* did_attach) {
    *did_attach = 0;
    if (!g_jvm) return NULL;
    JNIEnv* env = NULL;
    jint res = (*g_jvm)->GetEnv(g_jvm, (void**)&env, JNI_VERSION_1_6);
    if (res == JNI_EDETACHED) {
        if ((*g_jvm)->AttachCurrentThread(g_jvm, &env, NULL) == JNI_OK) {
            *did_attach = 1;
            return env;
        }
        return NULL;
    }
    return res == JNI_OK ? env : NULL;
}

static void release_env(int did_attach) {
    if (did_attach && g_jvm) {
        (*g_jvm)->DetachCurrentThread(g_jvm);
    }
}

static jstring to_jstring_n(JNIEnv* env, const uint8_t* ptr, size_t size) {
    if (!ptr || size == 0) {
        return (*env)->NewStringUTF(env, "");
    }
    char* buf = (char*)malloc(size + 1);
    if (!buf) return (*env)->NewStringUTF(env, "");
    memcpy(buf, ptr, size);
    buf[size] = '\0';
    jstring js = (*env)->NewStringUTF(env, buf);
    free(buf);
    return js;
}

static char* dup_cstr(const uint8_t* ptr, size_t size) {
    char* out = (char*)malloc(size + 1);
    if (!out) return NULL;
    if (ptr && size > 0) memcpy(out, ptr, size);
    out[size] = '\0';
    return out;
}

static Discord_String dstr_from_c(const char* s) {
    Discord_String ds;
    if (!s) {
        ds.ptr = (uint8_t*)"";
        ds.size = 0;
    } else {
        ds.ptr = (uint8_t*)s;
        ds.size = strlen(s);
    }
    return ds;
}

static jstring extract_result_error(JNIEnv* env, Discord_ClientResult* result) {
    if (!result) return (*env)->NewStringUTF(env, "Erreur inconnue");
    Discord_String errStr = {0};
    Discord_ClientResult_Error(result, &errStr);
    jstring js;
    if (errStr.ptr && errStr.size > 0) {
        js = to_jstring_n(env, errStr.ptr, errStr.size);
    } else {
        Discord_String fullStr = {0};
        Discord_ClientResult_ToString(result, &fullStr);
        js = to_jstring_n(env, fullStr.ptr, fullStr.size);
        if (fullStr.ptr) Discord_Free(fullStr.ptr);
    }
    if (errStr.ptr) Discord_Free(errStr.ptr);
    return js;
}

static void on_status_changed_cb(
    Discord_Client_Status status,
    Discord_Client_Error error,
    int32_t errorDetail,
    void* userData
) {
    (void)userData;
    int did_attach = 0;
    JNIEnv* env = get_env(&did_attach);
    if (!env || !g_bridge_cls || !g_on_status_changed) {
        release_env(did_attach);
        return;
    }

    jstring jUsername = NULL;
    if (status == Discord_Client_Status_Ready && g_client_initialized) {
        Discord_UserHandle user = {0};
        if (Discord_Client_GetCurrentUserV2(&g_client, &user)) {
            Discord_String nameStr = {0};
            if (Discord_UserHandle_GlobalName(&user, &nameStr) && nameStr.ptr && nameStr.size > 0) {
                jUsername = to_jstring_n(env, nameStr.ptr, nameStr.size);
                Discord_Free(nameStr.ptr);
            } else {
                if (nameStr.ptr) Discord_Free(nameStr.ptr);
                Discord_String dispStr = {0};
                Discord_UserHandle_DisplayName(&user, &dispStr);
                if (dispStr.ptr && dispStr.size > 0) {
                    jUsername = to_jstring_n(env, dispStr.ptr, dispStr.size);
                }
                if (dispStr.ptr) Discord_Free(dispStr.ptr);
            }
            if (!jUsername) {
                Discord_String unameStr = {0};
                Discord_UserHandle_Username(&user, &unameStr);
                jUsername = to_jstring_n(env, unameStr.ptr, unameStr.size);
                if (unameStr.ptr) Discord_Free(unameStr.ptr);
            }
            Discord_UserHandle_Drop(&user);
        }
    }
    if (!jUsername) {
        jUsername = (*env)->NewStringUTF(env, "");
    }

    (*env)->CallStaticVoidMethod(
        env,
        g_bridge_cls,
        g_on_status_changed,
        (jint)status,
        (jint)error,
        (jint)errorDetail,
        jUsername
    );
    (*env)->DeleteLocalRef(env, jUsername);
    release_env(did_attach);
}

static void on_token_expired_cb(void* userData) {
    (void)userData;
    int did_attach = 0;
    JNIEnv* env = get_env(&did_attach);
    if (env && g_bridge_cls && g_on_token_expired) {
        (*env)->CallStaticVoidMethod(env, g_bridge_cls, g_on_token_expired);
    }
    release_env(did_attach);
}

static void on_token_exchange_cb(
    Discord_ClientResult* result,
    Discord_String accessToken,
    Discord_String refreshToken,
    Discord_AuthorizationTokenType tokenType,
    int32_t expiresIn,
    Discord_String scopes,
    void* userData
) {
    (void)tokenType;
    jboolean isRefresh = (userData != NULL) ? JNI_TRUE : JNI_FALSE;
    int did_attach = 0;
    JNIEnv* env = get_env(&did_attach);
    if (env && g_bridge_cls && g_on_token_result) {
        bool ok = result ? Discord_ClientResult_Successful(result) : false;
        jstring jAccess = to_jstring_n(env, accessToken.ptr, accessToken.size);
        jstring jRefresh = to_jstring_n(env, refreshToken.ptr, refreshToken.size);
        jstring jErr = ok ? (*env)->NewStringUTF(env, "") : extract_result_error(env, result);

        (*env)->CallStaticVoidMethod(
            env,
            g_bridge_cls,
            g_on_token_result,
            isRefresh,
            (jboolean)(ok ? JNI_TRUE : JNI_FALSE),
            jAccess,
            jRefresh,
            (jint)expiresIn,
            jErr
        );
        (*env)->DeleteLocalRef(env, jAccess);
        (*env)->DeleteLocalRef(env, jRefresh);
        (*env)->DeleteLocalRef(env, jErr);
    }

    if (accessToken.ptr) Discord_Free(accessToken.ptr);
    if (refreshToken.ptr) Discord_Free(refreshToken.ptr);
    if (scopes.ptr) Discord_Free(scopes.ptr);
    if (result) Discord_ClientResult_Drop(result);
    release_env(did_attach);
}

static void on_authorize_cb(
    Discord_ClientResult* result,
    Discord_String code,
    Discord_String redirectUri,
    void* userData
) {
    AuthRequestCtx* ctx = (AuthRequestCtx*)userData;
    bool ok = result ? Discord_ClientResult_Successful(result) : false;

    if (ok && g_client_initialized && ctx && ctx->verifier && code.ptr && code.size > 0) {
        Discord_Client_GetToken(
            &g_client,
            ctx->app_id,
            code,
            dstr_from_c(ctx->verifier),
            redirectUri,
            on_token_exchange_cb,
            NULL,
            NULL
        );
    } else {
        int did_attach = 0;
        JNIEnv* env = get_env(&did_attach);
        if (env && g_bridge_cls && g_on_token_result) {
            jstring jEmpty = (*env)->NewStringUTF(env, "");
            jstring jErr = extract_result_error(env, result);
            (*env)->CallStaticVoidMethod(
                env,
                g_bridge_cls,
                g_on_token_result,
                JNI_FALSE,
                JNI_FALSE,
                jEmpty,
                jEmpty,
                (jint)0,
                jErr
            );
            (*env)->DeleteLocalRef(env, jEmpty);
            (*env)->DeleteLocalRef(env, jErr);
        }
        release_env(did_attach);
    }

    if (code.ptr) Discord_Free(code.ptr);
    if (redirectUri.ptr) Discord_Free(redirectUri.ptr);
    if (result) Discord_ClientResult_Drop(result);
}

static void on_sdk_log_cb(
    Discord_String message,
    Discord_LoggingSeverity severity,
    void* userData
) {
    (void)userData;
    int did_attach = 0;
    JNIEnv* env = get_env(&did_attach);
    if (env && g_bridge_cls && g_on_sdk_log) {
        jstring jMsg = to_jstring_n(env, message.ptr, message.size);
        (*env)->CallStaticVoidMethod(env, g_bridge_cls, g_on_sdk_log, (jint)severity, jMsg);
        (*env)->DeleteLocalRef(env, jMsg);
    }
    if (message.ptr) Discord_Free(message.ptr);
    release_env(did_attach);
}

static void on_update_token_cb(Discord_ClientResult* result, void* userData) {
    (void)userData;
    bool ok = result ? Discord_ClientResult_Successful(result) : false;

    if (ok && g_client_initialized) {
        Discord_Client_Status st = Discord_Client_GetStatus(&g_client);
        if (st == Discord_Client_Status_Disconnected) {
            Discord_Client_Connect(&g_client);
        }
    }

    int did_attach = 0;
    JNIEnv* env = get_env(&did_attach);
    if (env && g_bridge_cls && g_on_connect_token_result) {
        jstring jErr = ok ? (*env)->NewStringUTF(env, "") : extract_result_error(env, result);
        (*env)->CallStaticVoidMethod(
            env,
            g_bridge_cls,
            g_on_connect_token_result,
            (jboolean)(ok ? JNI_TRUE : JNI_FALSE),
            jErr
        );
        (*env)->DeleteLocalRef(env, jErr);
    }

    if (result) Discord_ClientResult_Drop(result);
    release_env(did_attach);
}

static void on_update_presence_cb(Discord_ClientResult* result, void* userData) {
    (void)userData;
    bool ok = result ? Discord_ClientResult_Successful(result) : false;

    int did_attach = 0;
    JNIEnv* env = get_env(&did_attach);
    if (env && g_bridge_cls && g_on_presence_result) {
        jstring jErr = ok ? (*env)->NewStringUTF(env, "") : extract_result_error(env, result);
        (*env)->CallStaticVoidMethod(
            env,
            g_bridge_cls,
            g_on_presence_result,
            (jboolean)(ok ? JNI_TRUE : JNI_FALSE),
            jErr
        );
        (*env)->DeleteLocalRef(env, jErr);
    }

    if (result) Discord_ClientResult_Drop(result);
    release_env(did_attach);
}

static void ensure_client(uint64_t app_id) {
    if (!g_client_initialized) {
        memset(&g_client, 0, sizeof(g_client));
        Discord_Client_Init(&g_client);
        g_client_initialized = 1;
        g_current_app_id = app_id;
        if (app_id != 0) {
            Discord_Client_SetApplicationId(&g_client, app_id);
        }
        Discord_Client_SetStatusChangedCallback(&g_client, on_status_changed_cb, NULL, NULL);
        Discord_Client_SetTokenExpirationCallback(&g_client, on_token_expired_cb, NULL, NULL);
        Discord_Client_AddLogCallback(&g_client, on_sdk_log_cb, NULL, NULL, Discord_LoggingSeverity_Info);
    } else if (app_id != 0 && app_id != g_current_app_id) {
        g_current_app_id = app_id;
        Discord_Client_SetApplicationId(&g_client, app_id);
    }
}

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void* reserved) {
    (void)reserved;
    g_jvm = vm;
    return JNI_VERSION_1_6;
}

JNIEXPORT void JNICALL
Java_com_parkrater_app_discord_DiscordSocialBridge_nativeInit(
    JNIEnv* env,
    jclass cls,
    jlong appId
) {
    if (!g_bridge_cls) {
        g_bridge_cls = (jclass)(*env)->NewGlobalRef(env, cls);
        g_on_status_changed = (*env)->GetStaticMethodID(
            env, g_bridge_cls, "onNativeStatusChanged", "(IIILjava/lang/String;)V");
        g_on_token_result = (*env)->GetStaticMethodID(
            env, g_bridge_cls, "onNativeTokenResult", "(ZZLjava/lang/String;Ljava/lang/String;ILjava/lang/String;)V");
        g_on_connect_token_result = (*env)->GetStaticMethodID(
            env, g_bridge_cls, "onNativeConnectTokenResult", "(ZLjava/lang/String;)V");
        g_on_token_expired = (*env)->GetStaticMethodID(
            env, g_bridge_cls, "onNativeTokenExpired", "()V");
        g_on_presence_result = (*env)->GetStaticMethodID(
            env, g_bridge_cls, "onNativePresenceResult", "(ZLjava/lang/String;)V");
        g_on_sdk_log = (*env)->GetStaticMethodID(
            env, g_bridge_cls, "onNativeSdkLog", "(ILjava/lang/String;)V");
    }
    ensure_client((uint64_t)appId);
}

JNIEXPORT void JNICALL
Java_com_parkrater_app_discord_DiscordSocialBridge_nativeAuthorize(
    JNIEnv* env,
    jclass cls,
    jlong appId
) {
    (void)env;
    (void)cls;
    uint64_t aid = (uint64_t)appId;
    ensure_client(aid);

    Discord_AuthorizationCodeVerifier verifier = {0};
    Discord_Client_CreateAuthorizationCodeVerifier(&g_client, &verifier);

    Discord_AuthorizationCodeChallenge challenge = {0};
    Discord_AuthorizationCodeVerifier_Challenge(&verifier, &challenge);

    Discord_String verifierStr = {0};
    Discord_AuthorizationCodeVerifier_Verifier(&verifier, &verifierStr);

    AuthRequestCtx* ctx = (AuthRequestCtx*)calloc(1, sizeof(AuthRequestCtx));
    if (!ctx) {
        if (verifierStr.ptr) Discord_Free(verifierStr.ptr);
        Discord_AuthorizationCodeChallenge_Drop(&challenge);
        Discord_AuthorizationCodeVerifier_Drop(&verifier);
        return;
    }
    ctx->app_id = aid;
    ctx->verifier = dup_cstr(verifierStr.ptr, verifierStr.size);
    if (verifierStr.ptr) Discord_Free(verifierStr.ptr);

    Discord_String scopes = {0};
    Discord_Client_GetDefaultPresenceScopes(&scopes);

    Discord_AuthorizationArgs args = {0};
    Discord_AuthorizationArgs_Init(&args);
    Discord_AuthorizationArgs_SetClientId(&args, aid);
    Discord_AuthorizationArgs_SetScopes(&args, scopes);
    Discord_AuthorizationArgs_SetCodeChallenge(&args, &challenge);

    Discord_Client_Authorize(&g_client, &args, on_authorize_cb, free_auth_ctx, ctx);

    Discord_AuthorizationArgs_Drop(&args);
    if (scopes.ptr) Discord_Free(scopes.ptr);
    Discord_AuthorizationCodeChallenge_Drop(&challenge);
    Discord_AuthorizationCodeVerifier_Drop(&verifier);
}

JNIEXPORT void JNICALL
Java_com_parkrater_app_discord_DiscordSocialBridge_nativeConnectWithToken(
    JNIEnv* env,
    jclass cls,
    jlong appId,
    jstring accessToken
) {
    (void)cls;
    uint64_t aid = (uint64_t)appId;
    int appChanged = g_client_initialized && (aid != 0 && aid != g_current_app_id);
    ensure_client(aid);
    const char* tok = (*env)->GetStringUTFChars(env, accessToken, NULL);
    Discord_Client_Status st = Discord_Client_GetStatus(&g_client);
    int sameTok = (g_last_access_token != NULL && tok != NULL && strcmp(g_last_access_token, tok) == 0);

    if (!appChanged && sameTok && st != Discord_Client_Status_Disconnected) {
        (*env)->ReleaseStringUTFChars(env, accessToken, tok);
        return;
    }

    free(g_last_access_token);
    g_last_access_token = tok ? strdup(tok) : NULL;

    Discord_Client_UpdateToken(
        &g_client,
        Discord_AuthorizationTokenType_Bearer,
        dstr_from_c(tok),
        on_update_token_cb,
        NULL,
        NULL
    );
    (*env)->ReleaseStringUTFChars(env, accessToken, tok);
}

JNIEXPORT void JNICALL
Java_com_parkrater_app_discord_DiscordSocialBridge_nativeRefreshToken(
    JNIEnv* env,
    jclass cls,
    jlong appId,
    jstring refreshToken
) {
    (void)cls;
    uint64_t aid = (uint64_t)appId;
    ensure_client(aid);
    const char* rtok = (*env)->GetStringUTFChars(env, refreshToken, NULL);
    Discord_Client_RefreshToken(
        &g_client,
        aid,
        dstr_from_c(rtok),
        on_token_exchange_cb,
        NULL,
        (void*)(intptr_t)1
    );
    (*env)->ReleaseStringUTFChars(env, refreshToken, rtok);
}

static void add_activity_button_if_valid(
    Discord_Activity* activity,
    const char* label,
    const char* url
) {
    if (!label || label[0] == '\0' || !url || url[0] == '\0') return;
    Discord_ActivityButton btn = {0};
    Discord_ActivityButton_Init(&btn);
    Discord_ActivityButton_SetLabel(&btn, dstr_from_c(label));
    Discord_ActivityButton_SetUrl(&btn, dstr_from_c(url));
    Discord_Activity_AddButton(activity, &btn);
    Discord_ActivityButton_Drop(&btn);
}

JNIEXPORT void JNICALL
Java_com_parkrater_app_discord_DiscordSocialBridge_nativeUpdatePresence(
    JNIEnv* env,
    jclass cls,
    jlong appId,
    jstring name,
    jstring details,
    jstring state,
    jstring largeImage,
    jstring largeText,
    jstring smallImage,
    jstring smallText,
    jstring btn1Label,
    jstring btn1Url,
    jstring btn2Label,
    jstring btn2Url,
    jlong startMs
) {
    (void)cls;
    ensure_client((uint64_t)appId);

    const char* cName = (*env)->GetStringUTFChars(env, name, NULL);
    const char* cDetails = (*env)->GetStringUTFChars(env, details, NULL);
    const char* cState = (*env)->GetStringUTFChars(env, state, NULL);
    const char* cLargeImg = (*env)->GetStringUTFChars(env, largeImage, NULL);
    const char* cLargeTxt = (*env)->GetStringUTFChars(env, largeText, NULL);
    const char* cSmallImg = (*env)->GetStringUTFChars(env, smallImage, NULL);
    const char* cSmallTxt = (*env)->GetStringUTFChars(env, smallText, NULL);
    const char* cBtn1Lbl = (*env)->GetStringUTFChars(env, btn1Label, NULL);
    const char* cBtn1Url = (*env)->GetStringUTFChars(env, btn1Url, NULL);
    const char* cBtn2Lbl = (*env)->GetStringUTFChars(env, btn2Label, NULL);
    const char* cBtn2Url = (*env)->GetStringUTFChars(env, btn2Url, NULL);

    Discord_Activity activity = {0};
    Discord_Activity_Init(&activity);
    Discord_Activity_SetType(&activity, Discord_ActivityTypes_Playing);
    Discord_Activity_SetName(&activity, dstr_from_c(cName));

    if (cDetails && cDetails[0] != '\0') {
        Discord_String dStr = dstr_from_c(cDetails);
        Discord_Activity_SetDetails(&activity, &dStr);
        if (cBtn1Url && cBtn1Url[0] != '\0') {
            Discord_String dUrl = dstr_from_c(cBtn1Url);
            Discord_Activity_SetDetailsUrl(&activity, &dUrl);
        }
    }
    if (cState && cState[0] != '\0') {
        Discord_String sStr = dstr_from_c(cState);
        Discord_Activity_SetState(&activity, &sStr);
        const char* stateTargetUrl = (cBtn2Url && cBtn2Url[0] != '\0') ? cBtn2Url : cBtn1Url;
        if (stateTargetUrl && stateTargetUrl[0] != '\0') {
            Discord_String sUrl = dstr_from_c(stateTargetUrl);
            Discord_Activity_SetStateUrl(&activity, &sUrl);
        }
    }

    if ((cLargeImg && cLargeImg[0] != '\0') || (cSmallImg && cSmallImg[0] != '\0')) {
        Discord_ActivityAssets assets = {0};
        Discord_ActivityAssets_Init(&assets);
        if (cLargeImg && cLargeImg[0] != '\0') {
            Discord_String li = dstr_from_c(cLargeImg);
            Discord_ActivityAssets_SetLargeImage(&assets, &li);
        }
        if (cLargeTxt && cLargeTxt[0] != '\0') {
            Discord_String lt = dstr_from_c(cLargeTxt);
            Discord_ActivityAssets_SetLargeText(&assets, &lt);
        }
        if (cBtn1Url && cBtn1Url[0] != '\0') {
            Discord_String lUrl = dstr_from_c(cBtn1Url);
            Discord_ActivityAssets_SetLargeUrl(&assets, &lUrl);
        }
        if (cSmallImg && cSmallImg[0] != '\0') {
            Discord_String si = dstr_from_c(cSmallImg);
            Discord_ActivityAssets_SetSmallImage(&assets, &si);
        }
        if (cSmallTxt && cSmallTxt[0] != '\0') {
            Discord_String st = dstr_from_c(cSmallTxt);
            Discord_ActivityAssets_SetSmallText(&assets, &st);
        }
        Discord_Activity_SetAssets(&activity, &assets);
        Discord_ActivityAssets_Drop(&assets);
    }

    add_activity_button_if_valid(&activity, cBtn1Lbl, cBtn1Url);
    add_activity_button_if_valid(&activity, cBtn2Lbl, cBtn2Url);

    Discord_Activity_SetSupportedPlatforms(
        &activity,
        (Discord_ActivityGamePlatforms)(
            Discord_ActivityGamePlatforms_Android | Discord_ActivityGamePlatforms_Desktop
        )
    );

    if (startMs > 0) {
        Discord_ActivityTimestamps ts = {0};
        Discord_ActivityTimestamps_Init(&ts);
        Discord_ActivityTimestamps_SetStart(&ts, (uint64_t)startMs);
        Discord_Activity_SetTimestamps(&activity, &ts);
        Discord_ActivityTimestamps_Drop(&ts);
    }

    Discord_Client_UpdateRichPresence(&g_client, &activity, on_update_presence_cb, NULL, NULL);
    Discord_Activity_Drop(&activity);

    (*env)->ReleaseStringUTFChars(env, name, cName);
    (*env)->ReleaseStringUTFChars(env, details, cDetails);
    (*env)->ReleaseStringUTFChars(env, state, cState);
    (*env)->ReleaseStringUTFChars(env, largeImage, cLargeImg);
    (*env)->ReleaseStringUTFChars(env, largeText, cLargeTxt);
    (*env)->ReleaseStringUTFChars(env, smallImage, cSmallImg);
    (*env)->ReleaseStringUTFChars(env, smallText, cSmallTxt);
    (*env)->ReleaseStringUTFChars(env, btn1Label, cBtn1Lbl);
    (*env)->ReleaseStringUTFChars(env, btn1Url, cBtn1Url);
    (*env)->ReleaseStringUTFChars(env, btn2Label, cBtn2Lbl);
    (*env)->ReleaseStringUTFChars(env, btn2Url, cBtn2Url);
}

JNIEXPORT void JNICALL
Java_com_parkrater_app_discord_DiscordSocialBridge_nativeClearPresence(
    JNIEnv* env,
    jclass cls
) {
    (void)env;
    (void)cls;
    if (g_client_initialized) {
        Discord_Client_ClearRichPresence(&g_client);
    }
}

JNIEXPORT void JNICALL
Java_com_parkrater_app_discord_DiscordSocialBridge_nativeDisconnect(
    JNIEnv* env,
    jclass cls
) {
    (void)env;
    (void)cls;
    if (g_client_initialized) {
        free(g_last_access_token);
        g_last_access_token = NULL;
        Discord_Client_Disconnect(&g_client);
    }
}

JNIEXPORT void JNICALL
Java_com_parkrater_app_discord_DiscordSocialBridge_nativeRunCallbacks(
    JNIEnv* env,
    jclass cls
) {
    (void)env;
    (void)cls;
    if (g_client_initialized) {
        Discord_RunCallbacks();
    }
}
