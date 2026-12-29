Pod::Spec.new do |s|
  s.name = 'AppServer'
  s.version = '1.0.0'
  s.summary = "Serves the owner's Frink apps to the app's own web view"
  s.description = s.summary
  s.license = 'MIT'
  s.author = 'Frink'
  s.homepage = 'https://github.com/benord-labs/frink'
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
