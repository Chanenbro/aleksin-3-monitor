FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY Monitor.csproj ./
RUN dotnet restore Monitor.csproj
COPY *.cs ./
COPY wwwroot/ ./wwwroot/
RUN dotnet publish Monitor.csproj -c Release --no-restore -o /out -p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /out/ ./
ENV Logging__LogLevel__Microsoft=Warning
ENV HOME=/var/lib/encaps ENCAPS_DATA_DIR=/var/lib/encaps ASPNETCORE_URLS=http://127.0.0.1:8187
RUN mkdir -p /var/lib/encaps && chown app:app /var/lib/encaps && chmod 700 /var/lib/encaps
COPY deploy/healthcheck.sh /app/healthcheck.sh
USER app
ENTRYPOINT ["dotnet","Monitor.dll"]
HEALTHCHECK --interval=30s --timeout=6s --start-period=20s --retries=3 CMD ["bash", "/app/healthcheck.sh"]
