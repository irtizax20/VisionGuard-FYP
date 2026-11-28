$env:GRADLE_USER_HOME = "D:\gradle-home"
$env:JAVA_HOME = "C:\Program Files\Java\jdk-17"
$env:PATH = "$env:JAVA_HOME\bin;" + $env:PATH
Set-Location "d:\VisionGuard-FYP-master\android"
.\gradlew.bat assembleRelease
