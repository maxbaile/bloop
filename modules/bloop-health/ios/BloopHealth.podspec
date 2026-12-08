Pod::Spec.new do |s|
  s.name           = 'BloopHealth'
  s.version        = '0.1.0'
  s.summary        = 'Write-only Apple Health export for Bloop'
  s.description    = 'Saves heart rate, night vitals, sleep stages and workouts to HealthKit, replacing its own samples per window.'
  s.license        = 'MIT'
  s.author         = 'bloop'
  s.homepage       = 'https://github.com/'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'HealthKit'
  s.source_files   = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
