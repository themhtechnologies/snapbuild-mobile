require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name = 'SnapbuildNativeAuth'
  s.version = package['version']
  s.summary = package['description']
  s.license = { :type => 'All rights reserved', :file => 'LICENSE' }
  s.homepage = 'https://github.com/themhtechnologies/snapbuild-mobile'
  s.author = 'SnapBuild'
  s.source = { :git => 'https://github.com/themhtechnologies/snapbuild-mobile.git', :tag => package['version'] }
  s.source_files = 'ios/Sources/**/*.{swift,h,m,c,cc,mm,cpp}'
  s.ios.deployment_target = '15.0'
  s.dependency 'Capacitor'
  s.swift_version = '5.1'
end
