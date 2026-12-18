cmake_minimum_required(VERSION 3.22.1)
project(parkraternative C)

# Pont JNI vers le Discord Social SDK officiel (libdiscord_partner_sdk.so extraite de l'AAR)
add_library(discord-partner-sdk SHARED IMPORTED)
set_target_properties(discord-partner-sdk PROPERTIES
    IMPORTED_LOCATION "${DISCORD_SDK_ROOT}/${ANDROID_ABI}/libdiscord_partner_sdk.so")

add_library(parkraterdiscord SHARED discord/discord_bridge.c)
target_include_directories(parkraterdiscord PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/discord")
target_link_libraries(parkraterdiscord discord-partner-sdk android log)
