// Electron builds a notification without a relevance score. HQ names the score
// first, and the request receives it on its way to Notification Center.
#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>
#import <objc/runtime.h>

static NSMutableDictionary<NSString *, NSNumber *> *HQAlertRanks(void) {
    static NSMutableDictionary *ranks;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ ranks = [NSMutableDictionary dictionary]; });
    return ranks;
}

static UNNotificationRequest *HQRankedRequest(UNNotificationRequest *request) {
    NSNumber *rank;
    NSMutableDictionary *ranks = HQAlertRanks();
    @synchronized (ranks) {
        rank = ranks[request.identifier];
        [ranks removeObjectForKey:request.identifier];
    }
    if (!rank) return request;
    UNMutableNotificationContent *content = [request.content mutableCopy];
    content.relevanceScore = rank.doubleValue;
    // An approval waits in the open app, so it never breaks through a Focus.
    content.interruptionLevel = UNNotificationInterruptionLevelActive;
    return [UNNotificationRequest requestWithIdentifier:request.identifier content:content trigger:request.trigger];
}

static void HQRankRequests(Class center) {
    SEL selector = @selector(addNotificationRequest:withCompletionHandler:);
    Method method = class_getInstanceMethod(center, selector);
    if (!method) return;
    typedef void (*Add)(id, SEL, UNNotificationRequest *, void (^)(NSError *));
    Add add = (Add)method_getImplementation(method);
    IMP ranked = imp_implementationWithBlock(^(id this, UNNotificationRequest *request, void (^done)(NSError *)) {
        add(this, selector, HQRankedRequest(request), done);
    });
    class_replaceMethod(center, selector, ranked, method_getTypeEncoding(method));
}

static BOOL HQRankAlert(NSString *identifier, double relevance) {
    if (!identifier.length || identifier.length > 512 || !isfinite(relevance) || relevance < 0 || relevance > 1) return NO;
    NSMutableDictionary *ranks = HQAlertRanks();
    @synchronized (ranks) {
        // An alert that never reached Notification Center must not collect here.
        if (ranks.count >= 200) [ranks removeAllObjects];
        ranks[identifier] = @(relevance);
    }
    return YES;
}

#ifndef HQ_RANK_TEST
static napi_value rankAlert(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        napi_value args[2];
        size_t argc = 2, size = 0;
        double relevance = -1;
        char identifier[513];
        napi_get_cb_info(env, info, &argc, args, NULL, NULL);
        if (argc < 2 || napi_get_value_string_utf8(env, args[0], identifier, sizeof(identifier), &size) != napi_ok ||
            napi_get_value_double(env, args[1], &relevance) != napi_ok) return NULL;
        static dispatch_once_t once;
        dispatch_once(&once, ^{
            HQRankRequests(object_getClass(UNUserNotificationCenter.currentNotificationCenter));
        });
        NSString *key = [NSString stringWithUTF8String:identifier];
        if (key) HQRankAlert(key, relevance);
        return NULL;
    }
}
#endif
