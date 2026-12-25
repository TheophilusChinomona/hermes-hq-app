// Remote notifications belong to the signed Electron process, never the Workspace helper.
// Keep Electron's delegate for local notices, reminder scheduling and approval actions.
#import <AppKit/AppKit.h>
#import <Security/SecTask.h>
#import <UserNotifications/UserNotifications.h>
#include <node_api.h>

static NSString *HQPushTopic(void) {
    NSString *topic = NSBundle.mainBundle.bundleIdentifier;
    if (![@[@"com.hqbot.preview2.mac", @"com.hqbot.desktop"] containsObject:topic]) return nil;
    SecTaskRef task = SecTaskCreateFromSelf(NULL);
    if (!task) return nil;
    id env = CFBridgingRelease(SecTaskCopyValueForEntitlement(
        task, CFSTR("com.apple.developer.aps-environment"), NULL));
    CFRelease(task);
    return [env isEqual:@"production"] ? topic : nil;
}

static napi_value pushTopic(napi_env env, napi_callback_info info) {
    napi_value value;
    napi_create_string_utf8(env, (HQPushTopic() ?: @"").UTF8String, NAPI_AUTO_LENGTH, &value);
    return value;
}

typedef struct {
    napi_async_work work;
    napi_deferred deferred;
    bool ask;
    bool local;
    const char *status;
} PushPermission;

static void checkPushPermission(napi_env env, void *context) {
    @autoreleasepool {
        PushPermission *job = context;
        job->status = "unavailable";
        if (!job->local && !HQPushTopic()) return;
        UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
        dispatch_semaphore_t done = dispatch_semaphore_create(0);
        __block const char *result = "unavailable";
        BOOL ask = job->ask;
        [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
            if (settings.authorizationStatus == UNAuthorizationStatusNotDetermined && ask) {
                [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound)
                                      completionHandler:^(BOOL granted, NSError *error) {
                    result = error ? "unavailable" : granted ? "allowed" : "denied";
                    dispatch_semaphore_signal(done);
                }];
                return;
            }
            switch (settings.authorizationStatus) {
                case UNAuthorizationStatusAuthorized:
                case UNAuthorizationStatusProvisional: result = "allowed"; break;
                case UNAuthorizationStatusDenied: result = "denied"; break;
                case UNAuthorizationStatusNotDetermined: result = "ask"; break;
                default: break;
            }
            dispatch_semaphore_signal(done);
        }];
        // A late response only updates the retained block. It cannot register a device.
        if (!dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, (ask ? 90 : 5) * NSEC_PER_SEC)))
            job->status = result;
    }
}

static void finishPushPermission(napi_env env, napi_status status, void *context) {
    PushPermission *job = context;
    napi_value value;
    napi_create_string_utf8(env, status == napi_ok ? job->status : "unavailable", NAPI_AUTO_LENGTH, &value);
    napi_resolve_deferred(env, job->deferred, value);
    napi_delete_async_work(env, job->work);
    free(job);
}

static napi_value pushPermission(napi_env env, napi_callback_info info) {
    napi_value arg, name, promise;
    size_t argc = 1;
    napi_get_cb_info(env, info, &argc, &arg, NULL, NULL);
    PushPermission *job = calloc(1, sizeof(PushPermission));
    if (argc) napi_get_value_bool(env, arg, &job->ask);
    napi_create_promise(env, &job->deferred, &promise);
    napi_create_string_utf8(env, "HQ push permission", NAPI_AUTO_LENGTH, &name);
    napi_create_async_work(env, NULL, name, checkPushPermission, finishPushPermission, job, &job->work);
    napi_queue_async_work(env, job->work);
    return promise;
}

// Local alerts need no push topic. This only reads the current answer.
static napi_value alertPermission(napi_env env, napi_callback_info info) {
    napi_value name, promise;
    PushPermission *job = calloc(1, sizeof(PushPermission));
    job->local = true;
    napi_create_promise(env, &job->deferred, &promise);
    napi_create_string_utf8(env, "HQ alert permission", NAPI_AUTO_LENGTH, &name);
    napi_create_async_work(env, NULL, name, checkPushPermission, finishPushPermission, job, &job->work);
    napi_queue_async_work(env, job->work);
    return promise;
}

static napi_value alertApp(napi_env env, napi_callback_info info) {
    napi_value value;
    napi_create_string_utf8(env, (NSBundle.mainBundle.bundleIdentifier ?: @"").UTF8String, NAPI_AUTO_LENGTH, &value);
    return value;
}

@interface HQPushDelegate : NSObject<UNUserNotificationCenterDelegate>
@property(nonatomic, weak) id<UNUserNotificationCenterDelegate> previous;
@property(atomic, copy) NSSet<NSString *> *connected;
@property(nonatomic) napi_threadsafe_function callback;
@end

static HQPushDelegate *pushObserver;

static NSDictionary *HQEnvelope(UNNotification *notification) {
    if (![notification.request.trigger isKindOfClass:UNPushNotificationTrigger.class]) return nil;
    id seal = notification.request.content.userInfo[@"seal"];
    return [seal isKindOfClass:NSDictionary.class] ? seal : nil;
}

@implementation HQPushDelegate
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))finish {
    NSString *kid = HQEnvelope(notification)[@"kid"];
    if ([kid isKindOfClass:NSString.class] && [self.connected containsObject:kid] &&
        NSRunningApplication.currentApplication.active) {
        // The foreground client owns local previews, quiet chats and Touch ID.
        finish(0);
        return;
    }
    id delegate = self.previous;
    if ([delegate respondsToSelector:_cmd])
        [delegate userNotificationCenter:center willPresentNotification:notification withCompletionHandler:finish];
    else finish(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList |
                UNNotificationPresentationOptionSound);
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
    didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void (^)(void))finish {
    NSDictionary *seal = HQEnvelope(response.notification);
    if (seal) {
        if ([response.actionIdentifier isEqual:UNNotificationDefaultActionIdentifier]) {
            NSDictionary *packet = @{@"seal":seal, @"identifier":response.notification.request.identifier,
                                      @"at":@((long long)(response.notification.date.timeIntervalSince1970 * 1000))};
            NSData *data = [NSJSONSerialization dataWithJSONObject:packet options:0 error:NULL];
            if (data && data.length <= 8192) {
                @synchronized (self) {
                    if (self.callback) {
                        void *payload = (__bridge_retained void *)data;
                        if (napi_call_threadsafe_function(self.callback, payload, napi_tsfn_nonblocking) != napi_ok)
                            CFRelease(payload);
                    }
                }
            }
        }
        finish();
        return;
    }
    id delegate = self.previous;
    if ([delegate respondsToSelector:_cmd])
        [delegate userNotificationCenter:center didReceiveNotificationResponse:response withCompletionHandler:finish];
    else finish();
}
@end

static void deliverPush(napi_env env, napi_value js, void *context, void *payload) {
    NSData *data = (__bridge_transfer NSData *)payload;
    if (!env || !js) return;
    napi_value arg, receiver;
    napi_create_string_utf8(env, data.bytes, data.length, &arg);
    napi_get_undefined(env, &receiver);
    napi_call_function(env, receiver, js, 1, &arg, NULL);
}

static void stopPushObserver(void *unused) {
    HQPushDelegate *observer = pushObserver;
    if (!observer) return;
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    if (center.delegate == observer) center.delegate = observer.previous;
    @synchronized (observer) {
        napi_release_threadsafe_function(observer.callback, napi_tsfn_abort);
        observer.callback = NULL;
    }
    pushObserver = nil;
}

static napi_value observePush(napi_env env, napi_callback_info info) {
    if (!HQPushTopic()) return NULL;
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    if (!pushObserver) {
        napi_value callback, name;
        size_t argc = 1;
        napi_get_cb_info(env, info, &argc, &callback, NULL, NULL);
        napi_create_string_utf8(env, "HQ notification activation", NAPI_AUTO_LENGTH, &name);
        napi_threadsafe_function fn;
        if (!argc || napi_create_threadsafe_function(env, callback, NULL, name, 32, 1, NULL, NULL, NULL,
                deliverPush, &fn) != napi_ok) return NULL;
        napi_unref_threadsafe_function(env, fn);
        pushObserver = [HQPushDelegate new];
        pushObserver.callback = fn;
        napi_add_env_cleanup_hook(env, stopPushObserver, NULL);
    }
    if (center.delegate != pushObserver) {
        pushObserver.previous = center.delegate;
        center.delegate = pushObserver;
    }
    return NULL;
}

static napi_value localPush(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value arg;
    napi_get_cb_info(env, info, &argc, &arg, NULL, NULL);
    uint32_t count = 0;
    if (argc && napi_get_array_length(env, arg, &count) == napi_ok && count <= 500) {
        NSMutableSet *keys = [NSMutableSet set];
        for (uint32_t i = 0; i < count; i++) {
            char kid[17];
            size_t size;
            napi_value item;
            if (napi_get_element(env, arg, i, &item) == napi_ok &&
                napi_get_value_string_utf8(env, item, kid, sizeof(kid), &size) == napi_ok && size == 16)
                [keys addObject:[NSString stringWithUTF8String:kid]];
        }
        pushObserver.connected = keys;
    }
    napi_value active;
    napi_get_boolean(env, NSRunningApplication.currentApplication.active, &active);
    return active;
}
