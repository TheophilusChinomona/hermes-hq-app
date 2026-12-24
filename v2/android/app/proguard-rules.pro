# JSch selects its algorithm implementations by class name.
# The app permits public key or password auth only. Kerberos uses the desktop JGSS API.
-keep class !com.jcraft.jsch.jgss.**,!com.jcraft.jsch.UserAuthGSSAPIWithMIC,com.jcraft.jsch.** { *; }
-dontwarn com.jcraft.jzlib.**
-dontwarn org.apache.logging.log4j.**
-dontwarn org.slf4j.**
-dontwarn com.sun.jna.**
-dontwarn org.newsclub.net.unix.**
-dontwarn org.bouncycastle.jsse.**
-dontwarn org.conscrypt.**
-dontwarn org.openjsse.**

# WebRTC Java callbacks are resolved via JNI.
-keep class org.webrtc.** { *; }
