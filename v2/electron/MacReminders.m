// Run inside HQ Bot so macOS associates pending reminders with the signed app.
// The worker never uses AppKit or the JS runtime. Notifications from other
// features are outside this module's identifier namespace.
#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>
#include <node_api.h>
#import "mac/ReminderSchedule.h"
#import "mac/MacPush.h"
#import "mac/AlertRank.h"
typedef struct {
    napi_async_work work;
    napi_deferred deferred;
    void *input;
    void *output;
} Sync;

static void reconcile(napi_env env, void *context) {
    @autoreleasepool {
        Sync *job = context;
        NSDictionary *request = (__bridge_transfer NSDictionary *)job->input;
        NSArray *accepted = HQReconcileReminders(UNUserNotificationCenter.currentNotificationCenter, request,
            // The person may still be answering macOS's own question.
            [request[@"ask"] isEqual:@YES] ? 90 : 3);
        job->output = (__bridge_retained void *)accepted;
    }
}

static void finish(napi_env env,napi_status status,void *context) {
    @autoreleasepool {
        Sync *job=context;
        NSArray *accepted=(__bridge_transfer NSArray *)job->output;
        napi_value result;
        napi_create_array(env,&result);
        uint32_t i=0;
        for (NSString *key in accepted) {
            napi_value value;
            napi_create_string_utf8(env,key.UTF8String,NAPI_AUTO_LENGTH,&value);
            napi_set_element(env,result,i++,value);
        }
        napi_resolve_deferred(env,job->deferred,result);
        napi_delete_async_work(env,job->work);
        free(job);
    }
}

static napi_value syncTasks(napi_env env,napi_callback_info info) {
    @autoreleasepool {
        napi_value arg,promise,name;
        size_t size=0,argc=1;
        napi_get_cb_info(env,info,&argc,&arg,NULL,NULL);
        if (!argc || napi_get_value_string_utf8(env,arg,NULL,0,&size)!=napi_ok || size>256000) {
            napi_throw_type_error(env,NULL,"Invalid reminder batch");return NULL;
        }
        NSMutableData *bytes=[NSMutableData dataWithLength:size+1];
        napi_get_value_string_utf8(env,arg,bytes.mutableBytes,size+1,&size);
        bytes.length=size;
        id input=[NSJSONSerialization JSONObjectWithData:bytes options:0 error:nil];
        if (![input isKindOfClass:NSDictionary.class] || ![input[@"keep"] isKindOfClass:NSArray.class] ||
            ![input[@"schedule"] isKindOfClass:NSArray.class]) {
            napi_throw_type_error(env,NULL,"Invalid reminder request");return NULL;
        }
        for (id key in (NSArray *)input[@"keep"]) {
            if (![key isKindOfClass:NSString.class]) {
                napi_throw_type_error(env,NULL,"Invalid reminder request");return NULL;
            }
        }
        for (id item in (NSArray *)input[@"schedule"]) {
            if (![item isKindOfClass:NSDictionary.class] ||
                ![item[@"at"] isKindOfClass:NSNumber.class] ||
                CFGetTypeID((__bridge CFTypeRef)item[@"at"]) == CFBooleanGetTypeID() ||
                ![item[@"key"] isKindOfClass:NSString.class] ||
                ![item[@"body"] isKindOfClass:NSString.class] ||
                (item[@"title"] && ![item[@"title"] isKindOfClass:NSString.class])) {
                napi_throw_type_error(env,NULL,"Invalid reminder request");return NULL;
            }
        }
        Sync *job=calloc(1,sizeof(Sync));
        job->input=(__bridge_retained void *)input;
        napi_create_promise(env,&job->deferred,&promise);
        napi_create_string_utf8(env,"HQ reminders",NAPI_AUTO_LENGTH,&name);
        napi_create_async_work(env,NULL,name,reconcile,finish,job,&job->work);
        napi_queue_async_work(env,job->work);
        return promise;
    }
}
NAPI_MODULE_INIT() {
    napi_value fn;
    napi_create_function(env,"syncTasks",NAPI_AUTO_LENGTH,syncTasks,NULL,&fn);
    napi_set_named_property(env,exports,"syncTasks",fn);
    napi_property_descriptor push[] = {
        {"pushTopic", NULL, pushTopic, NULL, NULL, NULL, napi_default, NULL},
        {"pushPermission", NULL, pushPermission, NULL, NULL, NULL, napi_default, NULL},
        {"alertPermission", NULL, alertPermission, NULL, NULL, NULL, napi_default, NULL},
        {"alertApp", NULL, alertApp, NULL, NULL, NULL, napi_default, NULL},
        {"rankAlert", NULL, rankAlert, NULL, NULL, NULL, napi_default, NULL},
        {"observePush", NULL, observePush, NULL, NULL, NULL, napi_default, NULL},
        {"localPush", NULL, localPush, NULL, NULL, NULL, napi_default, NULL},
    };
    napi_define_properties(env, exports, sizeof(push) / sizeof(*push), push);
    return exports;
}
