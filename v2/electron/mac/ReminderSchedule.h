#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>
#include <math.h>

// The worker thread waits only for this one batch. Late callbacks from a
// suspended window may not cancel or schedule reminders after a newer sync.
static NSArray<NSString *> *HQReconcileReminders(UNUserNotificationCenter *center,
    NSDictionary *request, NSTimeInterval timeout) {
    if (![request isKindOfClass:NSDictionary.class]) return @[];
    // Tasks and usage limits keep separate lists. No other prefix is touched.
    NSString *prefix = [request[@"prefix"] isEqual:@"hq.usage."] ? @"hq.usage." : @"hq.task.";
    BOOL ask = [request[@"ask"] isEqual:@YES];
    id rawKeep = request[@"keep"];
    id rawSchedule = request[@"schedule"];
    NSMutableSet<NSString *> *keep = [NSMutableSet set];
    if ([rawKeep isKindOfClass:NSArray.class]) {
        for (id entry in (NSArray *)rawKeep)
            if ([entry isKindOfClass:NSString.class]) [keep addObject:entry];
    }
    // Reminders that belong to another saved gateway. Leave them in both lists.
    NSMutableSet<NSString *> *others = [NSMutableSet set];
    id rawOthers = request[@"others"];
    if ([rawOthers isKindOfClass:NSArray.class]) {
        for (id entry in (NSArray *)rawOthers)
            if ([entry isKindOfClass:NSString.class]) [others addObject:entry];
    }
    [keep unionSet:others];
    NSArray *schedule = [rawSchedule isKindOfClass:NSArray.class] ? rawSchedule : @[];
    NSMutableArray *accepted = [NSMutableArray array];
    dispatch_group_t group = dispatch_group_create();
    __block BOOL finished = NO;
    dispatch_group_enter(group);
    [center getPendingNotificationRequestsWithCompletionHandler:^(NSArray<UNNotificationRequest *> *pending) {
        @synchronized (accepted) {
            if (!finished) {
                NSMutableArray *old = [NSMutableArray array];
                for (UNNotificationRequest *r in pending)
                    if ([r.identifier hasPrefix:prefix] && ![others containsObject:r.identifier]) [old addObject:r.identifier];
                if (old.count) [center removePendingNotificationRequestsWithIdentifiers:old];
            }
        }
        if (schedule.count) {
            dispatch_group_enter(group);
            void (^add)(BOOL) = ^(BOOL allowed) {
                @synchronized (accepted) {
                    if (allowed && !finished) for (id rawItem in schedule) {
                        if (![rawItem isKindOfClass:NSDictionary.class]) continue;
                        NSDictionary *item = rawItem;
                        id rawAt = item[@"at"];
                        id rawKey = item[@"key"];
                        id rawBody = item[@"body"];
                        id rawTitle = item[@"title"];
                        if (![rawAt isKindOfClass:NSNumber.class] ||
                            CFGetTypeID((__bridge CFTypeRef)rawAt) == CFBooleanGetTypeID() ||
                            ![rawKey isKindOfClass:NSString.class] ||
                            ![rawBody isKindOfClass:NSString.class]) continue;
                        double at = [rawAt doubleValue];
                        if (!isfinite(at)) continue;
                        NSString *key = rawKey;
                        NSString *body = rawBody;
                        NSTimeInterval delay = at / 1000 - NSDate.date.timeIntervalSince1970;
                        if (delay <= 0 || ![key hasPrefix:prefix]) continue;
                        UNMutableNotificationContent *content = [UNMutableNotificationContent new];
                        content.title = [rawTitle isKindOfClass:NSString.class] ? rawTitle : @"Task reminder";
                        content.body = body;
                        content.sound = UNNotificationSound.defaultSound;
                        UNNotificationRequest *r = [UNNotificationRequest requestWithIdentifier:key
                            content:content trigger:[UNTimeIntervalNotificationTrigger triggerWithTimeInterval:MAX(delay, 1) repeats:NO]];
                        dispatch_group_enter(group);
                        [center addNotificationRequest:r withCompletionHandler:^(NSError *error) {
                            if (!error) @synchronized (accepted) {
                                if (!finished) [accepted addObject:r.identifier];
                            }
                            dispatch_group_leave(group);
                        }];
                    }
                }
                dispatch_group_leave(group);
            };
            [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
                if (ask && settings.authorizationStatus == UNAuthorizationStatusNotDetermined) {
                    [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound)
                                          completionHandler:^(BOOL granted, NSError *error) { add(granted && !error); }];
                    return;
                }
                add(settings.authorizationStatus == UNAuthorizationStatusAuthorized ||
                    settings.authorizationStatus == UNAuthorizationStatusProvisional);
            }];
        }
        dispatch_group_leave(group);
    }];
    dispatch_group_enter(group);
    [center getDeliveredNotificationsWithCompletionHandler:^(NSArray<UNNotification *> *notifications) {
        @synchronized (accepted) {
            if (!finished) {
                NSMutableArray *old = [NSMutableArray array];
                for (UNNotification *n in notifications) {
                    NSString *key = n.request.identifier;
                    if ([key hasPrefix:prefix] && ![keep containsObject:key]) [old addObject:key];
                }
                // An allowance that has reset stays true. Only a task's alert is withdrawn.
                if (old.count && [prefix isEqual:@"hq.task."]) [center removeDeliveredNotificationsWithIdentifiers:old];
            }
        }
        dispatch_group_leave(group);
    }];
    dispatch_group_wait(group, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(timeout * NSEC_PER_SEC)));
    @synchronized (accepted) {
        finished = YES;
        return [accepted copy];
    }
}
