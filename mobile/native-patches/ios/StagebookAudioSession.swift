// Stagebook — SPDX-License-Identifier: GPL-3.0-only
// Drop-in AVAudioSession helper for Capacitor iOS / iPadOS.
//
// Usage:
// 1. Copy this file into `ios/App/App/StagebookAudioSession.swift` and add it to the App target in Xcode.
// 2. Call `StagebookAudioSession.configure()` inside `AppDelegate.swift`:
//      func application(
//          _ application: UIApplication,
//          didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
//      ) -> Bool {
//          StagebookAudioSession.configure()
//          return true
//      }

import AVFoundation
import Foundation

@objc final class StagebookAudioSession: NSObject {
    private static var observersInstalled = false

    /// Configures AVAudioSession for uninterrupted rehearsal MP3 and vocal playback
    /// when the device locks, enters background, or has the physical mute switch enabled.
    @objc static func configure() {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(
                .playback,
                mode: .default,
                options: [.allowAirPlay, .allowBluetoothA2DP]
            )
            try session.setActive(true)
        } catch {
            NSLog("StagebookAudioSession configuration failed: %@", error.localizedDescription)
        }

        if !observersInstalled {
            observersInstalled = true
            installObservers()
        }
    }

    private static func installObservers() {
        let center = NotificationCenter.default
        center.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { notification in
            guard
                let info = notification.userInfo,
                let typeRaw = info[AVAudioSessionInterruptionTypeKey] as? UInt,
                let type = AVAudioSession.InterruptionType(rawValue: typeRaw)
            else {
                return
            }

            if type == .ended {
                try? AVAudioSession.sharedInstance().setActive(true)
            }
        }
    }
}
