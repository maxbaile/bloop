Pod::Spec.new do |s|
  s.name           = 'WhoopBle'
  s.version        = '0.1.0'
  s.summary        = 'Minimal CoreBluetooth transport for the WHOOP 4.0 strap'
  s.description    = 'Scan, connect, subscribe and write over CoreBluetooth; framing and decoding live in JS.'
  s.license        = 'MIT'
  s.author         = 'bloop'
  s.homepage       = 'https://github.com/'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'CoreBluetooth'
  s.source_files   = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
