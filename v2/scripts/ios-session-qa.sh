#!/usr/bin/env bash
# Run from HQ Bot's project root with npm dependencies installed.
# Uses a new disposable simulator. Real SessionDrawer and styles, fictional Hermes data.
# Requires macOS, Xcode, XcodeGen and a compatible installed iOS runtime.
set -euo pipefail
root="${1:-$PWD}"
root="$(cd "$root" && pwd)"
test -f "$root/src/components/SessionDrawer.tsx"
test -d "$root/node_modules/esbuild"
command -v xcodegen >/dev/null
work="$(mktemp -d /tmp/hqb-swipe-check.XXXXXX)"
echo "Simulator test artifacts at $work"
cd "$work"
printf '%s\n' "$root" > repo
mkdir App UITests
cat > project.yml <<'HQ_TEST_FILE'
name: DrawerQA
options:
  deploymentTarget:
    iOS: '17.0'
settings:
  base:
    SWIFT_VERSION: '5.0'
    GENERATE_INFOPLIST_FILE: YES
    CODE_SIGNING_ALLOWED: NO
    TARGETED_DEVICE_FAMILY: '1'
targets:
  DrawerQA:
    type: application
    platform: iOS
    settings:
      base:
        PRODUCT_BUNDLE_IDENTIFIER: org.testhqbot.drawerqa
        INFOPLIST_KEY_UILaunchScreen_Generation: YES
        INFOPLIST_KEY_UISupportedInterfaceOrientations: UIInterfaceOrientationPortrait
    sources:
      - App
  DrawerUITests:
    type: bundle.ui-testing
    platform: iOS
    sources:
      - UITests
    settings:
      base:
        PRODUCT_BUNDLE_IDENTIFIER: org.testhqbot.drawerqa.uitests
        TEST_TARGET_NAME: DrawerQA
    dependencies:
      - target: DrawerQA
schemes:
  DrawerQA:
    build:
      targets:
        DrawerQA: all
    test:
      targets:
        - DrawerUITests
HQ_TEST_FILE
cat > bundle.cjs <<'HQ_TEST_FILE'
const fs = require('fs')
const path = require('path')
const dir = process.cwd()
const repo = fs.readFileSync('repo','utf8').trim()
const esbuild = require(path.join(repo,'node_modules/esbuild'))
esbuild.build({
  stdin:{contents:fs.readFileSync('probe.tsx','utf8'),loader:'tsx',resolveDir:repo},
  jsx:'automatic',bundle:true,platform:'browser',target:'safari17',minify:true,
  outfile:path.join(dir,'bundle.js'),loader:{'.woff2':'dataurl'},
  plugins:[{name:'store',setup(b){b.onResolve({filter:/^\.\.?\/store$/},()=>({path:path.join(dir,'store.ts')}))}}],
  nodePaths:[path.join(repo,'node_modules')]
}).then(()=>{
  const html = '<!DOCTYPE html><html data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>'+fs.readFileSync('bundle.css','utf8')+'</style></head><body><div id="root"></div><script>'+fs.readFileSync('bundle.js','utf8').replace(/<\/script/gi,'<\\/script')+'</script></body></html>'
  fs.writeFileSync('App/index.html',html)
})
HQ_TEST_FILE
cat > store.ts <<'HQ_TEST_FILE'
import {create} from 'zustand'
export const useHQ=create(()=>({prefs:{botChats:{},sessionPrefs:{}},threads:{'jasper::':{profile:'jasper',sid:'main',draft:'',rows:[],files:[],prompts:[]}},key:'jasper::',modal:undefined}))
export const get=useHQ.getState
export const set=useHQ.setState
export const hasUnread=()=>false
function unexpectedAction(){throw new Error('Unexpected action in session drawer fixture')}
export {unexpectedAction as openAgent,unexpectedAction as showFile,unexpectedAction as toggle,unexpectedAction as pref}
export function modal(value){useHQ.setState({modal:value})}
export function newChat(){window.chosen='new';modal()}
export const startDraft=newChat
export function selectBot(bot,sid){window.chosen=bot+'/'+sid;modal()}
export function toast(){}
HQ_TEST_FILE
cat > probe.tsx <<'HQ_TEST_FILE'
import {createRoot} from 'react-dom/client'
import {SessionDrawer} from './src/components/SessionDrawer'
import './src/tokens.css'
import './src/base.css'
import './src/shell.css'
import './src/chat.css'
import './src/inspector.css'
document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'
let last='', gestures='', error=''
window.addEventListener('error',e=>error=e.message)
for(const kind of ['pointerdown','pointermove','pointerup','pointercancel']){
  window.addEventListener(kind,e=>{
    if(kind==='pointerdown') gestures=''
    if(kind!=='pointermove'||!gestures.endsWith('m')) gestures+=kind==='pointermove'?'m':kind.slice(7,8)
  },true)
}
const bot={id:'jasper',name:'Jasper',shape:'square',color:'#C07629',session:'main'}
const t={sid:'main'}
const data=[['main','Active chat'],['first','Studio review'],['second','Material options'],['third','Garden notes']]
window.hq={call:async(method,params)=>{
  if(method!=='sessions'||params.profile!=='jasper')throw Error('Wrong scope')
  const rows=params.scope==='live'?data.slice(0,2):data.filter(d=>!params.query||d[1].toLowerCase().includes(params.query.toLowerCase()))
  return {sessions:rows.map(([id,title])=>({id,session_id:id,title,source:'gui',message_count:2}))}
}}
function report(){
 const q=(s)=>document.querySelector(s)
 const panel=q('.session-drawer[open]')
 const rows=Array.from(document.querySelectorAll('.session-drawer button.row .ellipsis')).map(el=>el.textContent)
 const top=q('.dialog-close')?.getBoundingClientRect().y
 const state=[q('.session-edge')?'ready':'loading',panel?(panel.classList.contains('dragging')?'dragging':'opened'):'closed',rows.join('/'),window.chosen||'',gestures,top,document.documentElement.dataset.theme,'err='+error].join('|')
 if(last!==state){window.webkit.messageHandlers.report.postMessage(state);last=state}
}
setInterval(report,100)
createRoot(document.getElementById('root')).render(<div className="conversation-panes" style={{height:'100%',width:'100%'}}>
<main className="chat"><div className="transcript"><div className="transcript-inner"><h2>Jasper</h2><p>Studio plans are ready.</p></div></div></main>
<SessionDrawer bot={bot} t={t}/></div>)
HQ_TEST_FILE
cat > App/Probe.swift <<'HQ_TEST_FILE'
import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate, WKScriptMessageHandler {
    var window: UIWindow?
    let status = UILabel()
    var view: WKWebView!
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let root = UIViewController()
        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(self, name: "report")
        view = WKWebView(frame: root.view.bounds, configuration: cfg)
        view.autoresizingMask = [.flexibleWidth,.flexibleHeight]
        view.scrollView.contentInsetAdjustmentBehavior = .never
        root.view.addSubview(view)
        status.isAccessibilityElement = true
        status.accessibilityIdentifier = "probe"
        status.text = "Boot"
        status.font = .systemFont(ofSize: 7)
        status.textColor = .clear
        status.numberOfLines = 3
        status.isUserInteractionEnabled = false
        status.frame = CGRect(x: 5, y: root.view.bounds.height-50, width: root.view.bounds.width-10, height: 50)
        status.autoresizingMask = [.flexibleWidth,.flexibleTopMargin]
        root.view.addSubview(status)
        let win = UIWindow(frame: UIScreen.main.bounds)
        win.rootViewController = root
        win.overrideUserInterfaceStyle = ProcessInfo.processInfo.arguments.contains("-test-dark") ? .dark : .light
        window = win
        win.makeKeyAndVisible()
        let url = Bundle.main.url(forResource:"index",withExtension:"html")!
        view.loadFileURL(url, allowingReadAccessTo:url.deletingLastPathComponent())
        return true
    }
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let value = message.body as? String else { return }
        status.accessibilityLabel = value
        print("QA " + value)
    }
}
HQ_TEST_FILE
cat > UITests/Swipe.swift <<'HQ_TEST_FILE'
import XCTest

final class SwipeTest: XCTestCase {
    func testSwipe() { verifyDrawer() }
    func testDark() { verifyDrawer() }
    private func verifyDrawer() {
        continueAfterFailure = false
        let app = XCUIApplication()
        let dark = name.contains("Dark")
        if dark { app.launchArguments.append("-test-dark") }
        app.launch()
        let probe = app.staticTexts["probe"]
        func check(_ text:String, timeout:Double = 4) {
            let result = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", text), object: probe)], timeout: timeout)
            let seen = probe.exists ? probe.label : String(app.debugDescription.prefix(1000))
            print("CHECK \(text) \(seen)")
            XCTAssertEqual(result,.completed,"Expected \(text) while seeing \(seen)")
        }
        func pt(_ x:Double, _ y:Double) -> XCUICoordinate {
            app.coordinate(withNormalizedOffset: CGVector(dx:x,dy:y))
        }
        func drag(_ from:Double,_ to:Double,_ y:Double) {
            pt(from,y).press(forDuration: 0.05, thenDragTo:pt(to,y),withVelocity:700,thenHoldForDuration:0.04)
        }
        func shot(_ name:String) {
            let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            a.name = name; a.lifetime = .keepAlways; add(a)
        }
        check("ready|closed",timeout:14)
        if dark {
            drag(0.67,0.15,0.61)
            check("ready|closed")
            pt(0.981,0.61).press(forDuration:0.05,thenDragTo:pt(0.90,0.61),withVelocity:100,thenHoldForDuration:0.2)
            check("ready|closed")
        }
        drag(0.981,0.15,0.61)
        check("opened|Studio review/Material options/Garden notes|")
        check(dark ? "|dark|" : "|light|")
        shot(dark ? "Jasper-dark" : "Jasper-drawer")
        XCTAssertEqual(app.keyboards.count, 0)
        if dark {
            let close = app.webViews.buttons["Close dialog"]
            XCTAssertTrue(close.isHittable)
            close.tap()
            check("ready|closed")
            return
        }
        drag(0.12,0.90,0.55)
        check("ready|closed")
        drag(0.98,0.16,0.52)
        check("opened|Studio review/Material options/Garden notes|")
        let search = app.webViews.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout:2),app.webViews.debugDescription)
        search.tap()
        let tutorial = app.buttons["Continue"]
        if tutorial.waitForExistence(timeout: 1.2) { tutorial.tap() }
        search.typeText("garden")
        check("opened|Garden notes|")
        shot("Jasper-filtered")
        let result = app.webViews.buttons.matching(NSPredicate(format:"label CONTAINS 'Garden notes'")).firstMatch
        XCTAssertTrue(result.waitForExistence(timeout:2),app.webViews.debugDescription)
        result.tap()
        check("closed||jasper/third|")
    }
}
HQ_TEST_FILE
node bundle.cjs
xcodegen generate
runtime="${HQ_SIM_RUNTIME:-$(xcrun simctl list runtimes -j | node -e 'const r=JSON.parse(require("fs").readFileSync(0,"utf8")).runtimes.filter(x=>x.isAvailable&&/^com\.apple\.CoreSimulator\.SimRuntime\.iOS-[0-9]+-[0-9]+$/.test(x.identifier));console.log((r.find(x=>x.version==="26.5")||r.at(-1))?.identifier||"")')}"
if [[ -z "$runtime" ]]; then echo "An iPhone simulator runtime is required" >&2; exit 1; fi
device="$(xcrun simctl create "HQ Bot Swipe $(basename "$work")" com.apple.CoreSimulator.SimDeviceType.iPhone-16 "$runtime")"
cleanup() {
  xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
  xcrun simctl delete "$device"
}
trap cleanup EXIT
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" > boot.log
result=0
xcodebuild -project DrawerQA.xcodeproj -scheme DrawerQA -destination "platform=iOS Simulator,id=$device" \
  -derivedDataPath "$work/build" -resultBundlePath "$work/swipe.xcresult" -parallel-testing-enabled NO test > build.log 2>&1 || result=$?
grep -E '^CHECK|error:|^\*\* TEST' build.log || tail -25 build.log
if [[ -d swipe.xcresult ]]; then
  xcrun xcresulttool export attachments --path swipe.xcresult --output-path screenshots --filter 'Jasper*'
fi
exit "$result"
