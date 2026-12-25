// Exercise the production ranking with real Apple request objects and a
// recording center. This program never opens the system center.
#define HQ_RANK_TEST
#include <math.h>
#include <assert.h>
#import "../../electron/mac/AlertRank.h"

@interface RankCenter : NSObject
@property (nonatomic, strong) NSMutableArray<UNNotificationRequest *> *added;
@end
@implementation RankCenter
- (void)addNotificationRequest:(UNNotificationRequest *)request withCompletionHandler:(void (^)(NSError *))done {
    [self.added addObject:request];
    if (done) done(nil);
}
@end

int main(void) {
    @autoreleasepool {
        HQRankRequests(RankCenter.class);
        RankCenter *center = [RankCenter new];
        center.added = [NSMutableArray array];
        UNMutableNotificationContent *content = [UNMutableNotificationContent new];
        content.title = @"Otto";
        content.body = @"Review an approval request";
        content.threadIdentifier = @"hq.chat.one";
        UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:@"one" content:content trigger:nil];
        __block int finished = 0;
        void (^done)(NSError *) = ^(NSError *error) { assert(!error); finished++; };

        assert(HQRankAlert(@"one", 1));
        [center addNotificationRequest:request withCompletionHandler:done];
        UNNotificationContent *shown = center.added[0].content;
        assert(shown.relevanceScore == 1 && shown.interruptionLevel == UNNotificationInterruptionLevelActive);
        assert([shown.title isEqual:@"Otto"] && [shown.body isEqual:content.body] && [shown.threadIdentifier isEqual:@"hq.chat.one"]);
        assert([center.added[0].identifier isEqual:@"one"]);

        // A score is used once, and other notifications pass through untouched.
        [center addNotificationRequest:request withCompletionHandler:done];
        assert(center.added[1] == request && finished == 2);
        assert(!HQRankAlert(@"", 1) && !HQRankAlert(@"two", 1.5) && !HQRankAlert(@"two", NAN));
        for (int i = 0; i < 400; i++) HQRankAlert([NSString stringWithFormat:@"%d", i], 0.5);
        assert(HQAlertRanks().count <= 200);
        puts("Verified macOS alert ranking");
    }
    return 0;
}
