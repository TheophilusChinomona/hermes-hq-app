// Exercise the production scheduler using real Apple notification objects
// and a recording center. This program never opens the system center.
#import "../../electron/mac/ReminderSchedule.h"

@interface RecordingCenter : NSObject
@property UNAuthorizationStatus authorizationStatus;
@property (nonatomic, strong) NSArray *removedPending;
@property (nonatomic, strong) NSArray *removedDelivered;
@property (nonatomic, strong) NSMutableArray<UNNotificationRequest *> *added;
@property (nonatomic, strong) UNNotificationRequest *request;
@property (nonatomic, copy) void (^deferred)(UNNotificationSettings *);
@property BOOL delaySettings;
@end

static UNNotificationRequest *sample(NSString *identifier) {
    return [UNNotificationRequest requestWithIdentifier:identifier
        content:[UNMutableNotificationContent new] trigger:nil];
}

@implementation RecordingCenter
- (void)getPendingNotificationRequestsWithCompletionHandler:(void (^)(NSArray *))complete {
    complete(@[sample(@"hq.task.previous"), sample(@"other.feature")]);
}
- (void)removePendingNotificationRequestsWithIdentifiers:(NSArray *)ids {
    self.removedPending = ids;
}
- (void)getDeliveredNotificationsWithCompletionHandler:(void (^)(NSArray *))complete {
    NSMutableArray *delivered = [NSMutableArray array];
    for (NSString *key in @[@"hq.task.keep", @"hq.task.old", @"other.feature"]) {
        RecordingCenter *entry = [RecordingCenter new];
        entry.request = sample(key);
        [delivered addObject:entry];
    }
    complete(delivered);
}
- (void)removeDeliveredNotificationsWithIdentifiers:(NSArray *)ids {
    self.removedDelivered = ids;
}
- (void)getNotificationSettingsWithCompletionHandler:(void (^)(UNNotificationSettings *))complete {
    if (self.delaySettings) self.deferred = complete;
    else complete((UNNotificationSettings *)self);
}
- (void)addNotificationRequest:(UNNotificationRequest *)r withCompletionHandler:(void (^)(NSError *))complete {
    [self.added addObject:r];
    NSError *error = [r.identifier isEqual:@"hq.task.failed"] ?
        [NSError errorWithDomain:@"fixture" code:1 userInfo:nil] : nil;
    complete(error);
}
- (void)requestAuthorizationWithOptions:(UNAuthorizationOptions)options completionHandler:(void (^)(BOOL, NSError *))complete {
    self.authorizationStatus = UNAuthorizationStatusAuthorized;
    complete(YES, nil);
}
@end

int main(void) {
    @autoreleasepool {
        NSTimeInterval now = NSDate.date.timeIntervalSince1970 * 1000;
        NSDictionary *input = @{
            @"keep": @[@"hq.task.keep"],
            @"schedule": @[
                @{@"key":@"hq.task.next", @"body":@"Open Tasks", @"at":@(now+60000)},
                @{@"key":@"hq.task.failed", @"body":@"Failed", @"at":@(now+90000)},
                @{@"key":@"hq.task.overdue", @"body":@"Expired", @"at":@(now-60000)},
                @{@"key":@"other.feature", @"body":@"Unrelated", @"at":@(now+60000)}
            ]
        };
        for (NSNumber *state in @[@(UNAuthorizationStatusDenied), @(UNAuthorizationStatusNotDetermined),
                @(UNAuthorizationStatusAuthorized), @(UNAuthorizationStatusProvisional)]) {
            RecordingCenter *center = [RecordingCenter new];
            center.added = [NSMutableArray array];
            center.authorizationStatus = state.integerValue;
            NSArray *saved = HQReconcileReminders((UNUserNotificationCenter *)center, input, 1);
            assert([center.removedPending isEqual:@[@"hq.task.previous"]]);
            assert([center.removedDelivered isEqual:@[@"hq.task.old"]]);
            if (center.authorizationStatus == UNAuthorizationStatusDenied ||
                center.authorizationStatus == UNAuthorizationStatusNotDetermined) {
                assert(!saved.count && !center.added.count);
                continue;
            }
            assert([saved isEqual:@[@"hq.task.next"]]);
            assert(center.added.count == 2);
            UNNotificationRequest *r = center.added.firstObject;
            assert([r.content.body isEqual:@"Open Tasks"] && [r.content.title isEqual:@"Task reminder"]);
            assert(!r.trigger.repeats);
            NSTimeInterval seconds = ((UNTimeIntervalNotificationTrigger *)r.trigger).timeInterval;
            assert(seconds > 55 && seconds <= 60.1);
        }
        // Another gateway's pending and delivered reminders stay.
        RecordingCenter *shared = [RecordingCenter new];
        shared.added = [NSMutableArray array];
        shared.authorizationStatus = UNAuthorizationStatusAuthorized;
        HQReconcileReminders((UNUserNotificationCenter *)shared,
            @{@"keep": @[], @"schedule": @[], @"others": @[@"hq.task.previous", @"hq.task.old"]}, 1);
        assert(!shared.removedPending);
        assert([shared.removedDelivered isEqual:@[@"hq.task.keep"]]);
        RecordingCenter *delayed = [RecordingCenter new];
        delayed.authorizationStatus = UNAuthorizationStatusAuthorized;
        delayed.added = [NSMutableArray array];
        delayed.delaySettings = YES;
        assert(!HQReconcileReminders((UNUserNotificationCenter *)delayed, input, 0.01).count);
        assert(delayed.deferred);
        delayed.deferred((UNNotificationSettings *)delayed);
        delayed.deferred = nil;
        assert(!delayed.added.count);
        // Usage resets keep their own list, title and delivered alerts, and may ask first.
        RecordingCenter *usage = [RecordingCenter new];
        usage.authorizationStatus = UNAuthorizationStatusNotDetermined;
        usage.added = [NSMutableArray array];
        NSArray *resets = HQReconcileReminders((UNUserNotificationCenter *)usage, @{@"prefix": @"hq.usage.", @"ask": @YES, @"keep": @[],
            @"schedule": @[@{@"key":@"hq.usage.one", @"title":@"Weekly Has Reset", @"body":@"Full again", @"at":@(now+60000)},
                           @{@"key":@"hq.task.one", @"body":@"Another list", @"at":@(now+60000)}]}, 1);
        assert([resets isEqual:@[@"hq.usage.one"]] && usage.added.count == 1);
        assert([usage.added.firstObject.content.title isEqual:@"Weekly Has Reset"]);
        assert(!usage.removedPending && !usage.removedDelivered);
        puts("Verified macOS reminder scheduling, denials, isolated withdrawals, failures and timeout.");
    }
    return 0;
}
