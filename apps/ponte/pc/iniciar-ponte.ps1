# ===========================================================================
#  PONTE DO CULTO — iniciar
#
#  E o "app" da area de trabalho. A pessoa liga este PC, da dois cliques, e
#  ele faz o que da para fazer sozinho daqui:
#
#    1. abre o Holyrics, se estiver fechado
#    2. sobe a ponte
#    3. abre o GUIA DE CHEGADA, que mede o resto e conduz a pessoa pelos
#       passos que dependem de mao (nobreak, cabos, notebook, mesa de som)
#
#  Por que existe: em 12/11 a igreja chegou para o culto de quinta e a ponte
#  estava parada, porque o PC tinha reiniciado e nada a subia de volta. Quem
#  opera nao tem que saber de venv nem de linha de comando.
#
#  Por que em PowerShell e nao em .bat: a primeira versao era .bat e morria
#  na linha que abria o navegador depois de uma espera. Em arquivo de lote,
#  `start "" cmd /c "... & start "" url"` tem aspas dentro de aspas e o
#  interpretador se perde. Aqui isso e uma linha so e nao tem armadilha.
# ===========================================================================

$ErrorActionPreference = "Stop"
# A pasta e ONDE ESTE ARQUIVO ESTA, nao um caminho escrito a mao. Estava
# escrito "C:\Users\User\ponte-teste", que so existe no PC do Holyrics: o
# mesmo pacote, baixado no notebook, procuraria o Python numa pasta que la
# nao existe.
$PASTA    = $PSScriptRoot
$PORTA    = 8700
$PAINEL   = "http://127.0.0.1:$PORTA"
$HOLYRICS = "C:\Holyrics\Holyrics.exe"
# O navegador do guia: Chrome em qualquer um dos lugares onde ele costuma estar e,
# se nao houver, o Edge (tambem abre como aplicativo). Antes era so o caminho do
# Chrome de 64 bits: num PC com ele em outro lugar o guia caia no navegador comum.
$CHROME = ""
foreach ($c in @(
        "C:\Program Files\Google\Chrome\Application\chrome.exe",
        "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
        "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        "C:\Program Files\Microsoft\Edge\Application\msedge.exe")) {
    if ($c -and (Test-Path $c)) { $CHROME = $c; break }
}
# O andamento que a tela de abertura (abrindo.html) mostra. Fica na pasta
# temporaria, e nao na do projeto, para nao contar como arquivo "mudado" na
# comparacao de versao com a web.
$ANDAMENTO = Join-Path $env:TEMP "ponte-abertura.js"
$env:PONTE_ANDAMENTO = $ANDAMENTO

$Host.UI.RawUI.WindowTitle = "Ponte do Culto"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Linha { Write-Host ("  " + ("=" * 56)) -ForegroundColor DarkGray }
# Uma tentativa de conexao a porta: leva milissegundos. O Get-NetTCPConnection,
# que estava aqui, carrega o modulo de rede inteiro do Windows (segundos, e num PC
# recem-ligado, muitos segundos) so para responder sim ou nao.
function Escutando {
    $c = New-Object System.Net.Sockets.TcpClient
    try {
        $r = $c.BeginConnect("127.0.0.1", $PORTA, $null, $null)
        return ($r.AsyncWaitHandle.WaitOne(300) -and $c.Connected)
    } catch { return $false } finally { $c.Close() }
}
function Andamento {
    param($etapa)
    try {
        [System.IO.File]::WriteAllText($ANDAMENTO, "window.PONTE_ABERTURA={etapa:'$etapa'};")
    } catch { }
}

# Abre o guia direto, sem a tela de abertura: so para quando a ponte JA estava no
# ar (nao ha o que esperar). Como aplicativo (sem barra de navegador) quando ha
# Chrome ou Edge, e no navegador padrao quando nao ha.
$ABRIR = {
    param($painel, $chrome)
    # /aqui e a pagina DESTE PC: o que ela mostra depende do papel da maquina
    # (maquina.yaml). Uma ponte antiga, que ainda nao foi reiniciada, nao tem
    # essa pagina; abrir nela daria "nao encontrado" na cara de quem so quer
    # comecar, entao cai para o painel.
    # ?inicio=1: no PC principal, abre o painel do operador com o tour rapido
    # (06/12/2026). Nos outros PCs a pagina ignora o parametro.
    $destino = "$painel/aqui?inicio=1"
    try { Invoke-WebRequest $destino -UseBasicParsing -TimeoutSec 4 | Out-Null }
    catch { $destino = $painel }
    if ($chrome -and (Test-Path $chrome)) { Start-Process $chrome "--app=$destino --window-size=1280,900" }
    else { Start-Process $destino }
}

Write-Host ""
Linha
Write-Host "    PONTE DO CULTO" -ForegroundColor Cyan
Linha
Write-Host ""

# --- O papel desta maquina (maquina.yaml). So o PC do Holyrics abre o
#     Holyrics: no notebook e no PC do som isso seria uma mensagem de erro
#     sem sentido para quem esta ali.
$PAPEL = "holyrics"
$arqMaquina = Join-Path $PASTA "maquina.yaml"
if (Test-Path $arqMaquina) {
    $linha = Select-String -Path $arqMaquina -Pattern '^\s*papel\s*:\s*(\w+)' | Select-Object -First 1
    if ($linha) { $PAPEL = $linha.Matches[0].Groups[1].Value }
}

# --- 1. A trava (mutex) vem ANTES de tudo, porque decide o que fazer a seguir.
#        Ela e o que segura dois cliques QUASE JUNTOS. So olhar a porta nao
#        basta: em 12/11 dois inicios com 2 segundos de diferenca passaram os
#        dois pelo "ja esta no ar?" -- nenhum tinha subido ainda -- e ficaram
#        duas pontes, uma delas pendurada sem porta. A trava e do Windows, vale
#        entre janelas, e se solta sozinha se esta fechar.
$trava = New-Object System.Threading.Mutex($false, "Global\PonteDoCulto-8700")
$minha = $false
try { $minha = $trava.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $minha = $true }
$jaNoAr = ((-not $minha) -or (Escutando))

# --- 2. A TELA DE ABERTURA. Abre agora, antes de qualquer coisa demorada
#        (Holyrics, atualizacao, subida da ponte): quem liga o PC ve na hora que
#        algo esta acontecendo e o que falta. Ela mesma vai para o guia quando a
#        ponte atender. Antes o guia so abria depois de a ponte subir, e
#        desistia em 20 s: num PC lento, ligando junto com o Windows, nunca abria.
if (-not $jaNoAr) {
    Andamento $(if ($PAPEL -eq "holyrics") { "holyrics" } else { "atualizar" })
    $pagina = [Uri](Join-Path $PASTA "abrindo.html")
    $estado = [Uri]$ANDAMENTO
    $tela = $pagina.AbsoluteUri + "?porta=$PORTA&holyrics=" + $(if ($PAPEL -eq "holyrics") { "1" } else { "0" }) +
            "&status=" + [Uri]::EscapeDataString($estado.AbsoluteUri)
    if ((Test-Path (Join-Path $PASTA "abrindo.html")) -and $CHROME) {
        Start-Process $CHROME "--app=`"$tela`" --window-size=1280,900"
    } elseif (Test-Path (Join-Path $PASTA "abrindo.html")) {
        Start-Process $tela
    }
}

# --- 3. Holyrics. Sem ele nao ha telao; e ele demora a abrir, entao sai
#        primeiro e vai carregando enquanto a ponte sobe. So o PC do Holyrics o
#        abre: no notebook e no PC do som isso seria uma mensagem de erro sem
#        sentido para quem esta ali.
if ($PAPEL -ne "holyrics") {
    Write-Host "    Este PC: $PAPEL. O Holyrics fica no PC principal." -ForegroundColor Gray
} elseif (Get-Process Holyrics -ErrorAction SilentlyContinue) {
    Write-Host "    Holyrics: ja estava aberto." -ForegroundColor Gray
} elseif (Test-Path $HOLYRICS) {
    Write-Host "    Holyrics: abrindo..." -ForegroundColor Gray
    Start-Process $HOLYRICS -WorkingDirectory (Split-Path $HOLYRICS)
} else {
    # SO ASCII DENTRO DE TEXTO NESTE ARQUIVO. O PowerShell 5.1 le .ps1 sem BOM
    # como ANSI; um travessao em UTF-8 tem um byte que vira aspas e FECHA O
    # TEXTO NO MEIO. Isso quebrou este arquivo em 12/11 -- e ele roda no login.
    Write-Host "    Holyrics: NAO ACHEI em $HOLYRICS. Abra na mao." -ForegroundColor Yellow
}

# --- 4. Ja esta no ar? Entao nao sobe outra. Duas pontes na mesma porta
#        dariam erro, e quem opera acharia que quebrou alguma coisa.
if ($jaNoAr) {
    Write-Host "    A ponte JA ESTA no ar ou subindo. Abrindo o guia..." -ForegroundColor Green
    for ($i = 0; $i -lt 60 -and -not (Escutando); $i++) { Start-Sleep -Milliseconds 500 }
    & $ABRIR $PAINEL $CHROME
    Start-Sleep -Seconds 3
    exit 0
}

# --- 5. O Windows abre as coisas da pasta "Iniciar" uns 10 s depois de o usuario
#        entrar (ele espera o desktop assentar). Este valor, so deste usuario e
#        sem pedir administrador, tira essa espera. Vale a partir do proximo
#        login. E, se o atalho que liga a ponte junto com o Windows nao estiver
#        na pasta Iniciar (PC instalado antes de ele existir, ou apagado sem
#        querer), recria. Nada disso pode atrapalhar a subida: tudo em try.
try {
    $chaveExplorer = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Serialize"
    if (-not (Test-Path $chaveExplorer)) { New-Item -Path $chaveExplorer -Force | Out-Null }
    $atraso = (Get-ItemProperty -Path $chaveExplorer -Name StartupDelayInMSec -ErrorAction SilentlyContinue).StartupDelayInMSec
    if ($atraso -ne 0) {
        Set-ItemProperty -Path $chaveExplorer -Name StartupDelayInMSec -Value 0 -Type DWord
    }
    $lnk = Join-Path ([Environment]::GetFolderPath("Startup")) "Ponte do Culto.lnk"
    if (-not (Test-Path $lnk)) {
        $a = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
        $a.TargetPath = Join-Path $PASTA "iniciar-ponte.bat"; $a.WorkingDirectory = $PASTA
        $a.WindowStyle = 7; $a.Description = "Liga a Ponte do Culto deste PC"
        $a.Save()
    }
} catch { }

$python = Join-Path $PASTA ".venv\Scripts\python.exe"
if (-not (Test-Path $python)) {
    Andamento "erro"
    Write-Host "    NAO ACHEI o Python da ponte em:" -ForegroundColor Red
    Write-Host "    $python" -ForegroundColor Red
    Write-Host ""
    Write-Host "    Isso quer dizer que a instalacao foi movida ou apagada." -ForegroundColor Yellow
    Read-Host "    Tecle ENTER para fechar"
    exit 1
}

# --- 6. A tela de abertura vai sozinha para o guia assim que a ponte atender
#        (ela pergunta a porta a cada instante). Nao ha mais um "job" que
#        esperava 20 s e desistia: cada job e um PowerShell inteiro a mais.
Andamento "atualizar"

Write-Host "    Ponte: subindo. A tela de abertura leva ao guia sozinha." -ForegroundColor Gray
Write-Host ""
Write-Host "    NAO FECHE ESTA JANELA durante o culto." -ForegroundColor Yellow
Write-Host "    Fechar esta janela DESLIGA a ponte." -ForegroundColor Yellow
Write-Host ""
Linha
Write-Host ""

Set-Location $PASTA
# iniciar.py sobe o app.py e cuida dele: atualiza ao ligar, religa depois
# do botao Atualizar, e volta para a versao anterior se a nova nao subir.
& $python iniciar.py

# --- Se chegou aqui, o Python saiu: ou alguem fechou, ou deu erro. A pausa
#     existe para a mensagem acima ficar legivel, em vez de a janela sumir
#     antes de qualquer um conseguir ler.
Andamento "erro"
Write-Host ""
Linha
Write-Host "    A PONTE PAROU." -ForegroundColor Yellow
Write-Host "    Se foi erro, a explicacao esta logo acima." -ForegroundColor Gray
Linha
Read-Host "    Tecle ENTER para fechar"
