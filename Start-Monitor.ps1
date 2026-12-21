$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
if(!$env:ENCAPS_PG_USER -or !$env:ENCAPS_PG_PASSWORD){
 $credential=Import-Clixml -LiteralPath "$env:LOCALAPPDATA/EncapsMonitorDemo/telemetry.xml"
 $env:ENCAPS_PG_USER=$credential.UserName
 $env:ENCAPS_PG_PASSWORD=$credential.GetNetworkCredential().Password
}
dotnet run --no-launch-profile --no-build
