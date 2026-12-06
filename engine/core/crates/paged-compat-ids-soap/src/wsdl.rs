/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! The service description, written for paged (PM-0022 §5: no Adobe file
//! is copied). It describes what [`crate::codec`] reads and writes; the
//! element names are the ones clients exchange.

/// The WSDL 1.1 description of the service, its endpoint at `location`.
pub fn wsdl(location: &str) -> String {
    TEMPLATE.replace("{LOCATION}", &paged_fmt::xml::escape_attr(location))
}

/// The endpoint a client that reached the server as `host` (a `Host`
/// header) posts to.
pub fn location_for_host(host: &str) -> String {
    format!("http://{host}/service")
}

const TEMPLATE: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<!--
  paged: the InDesign Server SOAP interface (RunScript, BeginSession,
  EndSession), as paged serves it. Written for paged from public
  documentation (engine ADR 1325); not an Adobe file.
-->
<definitions name="Service"
    targetNamespace="http://ns.adobe.com/InDesign/soap/"
    xmlns="http://schemas.xmlsoap.org/wsdl/"
    xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/"
    xmlns:xsd="http://www.w3.org/2001/XMLSchema"
    xmlns:IDSP="http://ns.adobe.com/InDesign/soap/">
  <types>
    <xsd:schema targetNamespace="http://ns.adobe.com/InDesign/soap/"
        elementFormDefault="unqualified" attributeFormDefault="unqualified">
      <!-- A name/value pair a script reads through app.scriptArgs. -->
      <xsd:complexType name="ScriptArg">
        <xsd:sequence>
          <xsd:element name="name" type="xsd:string"/>
          <xsd:element name="value" type="xsd:string"/>
        </xsd:sequence>
      </xsd:complexType>
      <!-- scriptText or scriptFile names the script; scriptLanguage is
           javascript (the default) or uxpscript. -->
      <xsd:complexType name="RunScriptParameters">
        <xsd:sequence>
          <xsd:element name="scriptText" type="xsd:string" minOccurs="0" nillable="true"/>
          <xsd:element name="scriptLanguage" type="xsd:string" minOccurs="0" nillable="true"/>
          <xsd:element name="scriptFile" type="xsd:string" minOccurs="0" nillable="true"/>
          <xsd:element name="scriptArgs" type="IDSP:ScriptArg" minOccurs="0" maxOccurs="unbounded"/>
        </xsd:sequence>
      </xsd:complexType>
      <!-- A value: its data element carries xsi:type (xsd:string,
           xsd:boolean, xsd:long, xsd:double, IDSP:List, IDSP:Object);
           undefined and null leave it out. -->
      <xsd:complexType name="Data">
        <xsd:sequence>
          <xsd:element name="data" type="xsd:anyType" minOccurs="0" nillable="true"/>
        </xsd:sequence>
      </xsd:complexType>
      <xsd:complexType name="List">
        <xsd:sequence>
          <xsd:element name="item" type="IDSP:Data" minOccurs="0" maxOccurs="unbounded"/>
        </xsd:sequence>
      </xsd:complexType>
      <!-- An object of the scripting object model, by its specifier. -->
      <xsd:complexType name="Object">
        <xsd:sequence>
          <xsd:element name="specifierData" type="xsd:string"/>
          <xsd:element name="objectType" type="xsd:string"/>
          <xsd:element name="specifierForm" type="xsd:string"/>
        </xsd:sequence>
      </xsd:complexType>
      <xsd:complexType name="Result">
        <xsd:sequence>
          <xsd:element name="errorCode" type="xsd:int"/>
        </xsd:sequence>
      </xsd:complexType>
      <xsd:element name="RunScript">
        <xsd:complexType>
          <xsd:sequence>
            <xsd:element name="runScriptParameters" type="IDSP:RunScriptParameters"/>
          </xsd:sequence>
        </xsd:complexType>
      </xsd:element>
      <xsd:element name="RunScriptResponse">
        <xsd:complexType>
          <xsd:sequence>
            <xsd:element name="errorNumber" type="xsd:int"/>
            <xsd:element name="errorString" type="xsd:string" minOccurs="0"/>
            <xsd:element name="scriptResult" type="IDSP:Data" minOccurs="0"/>
          </xsd:sequence>
        </xsd:complexType>
      </xsd:element>
      <xsd:element name="BeginSession">
        <xsd:complexType>
          <xsd:sequence/>
        </xsd:complexType>
      </xsd:element>
      <xsd:element name="BeginSessionResponse">
        <xsd:complexType>
          <xsd:sequence>
            <xsd:element name="sessionID" type="xsd:unsignedInt"/>
          </xsd:sequence>
        </xsd:complexType>
      </xsd:element>
      <xsd:element name="EndSession">
        <xsd:complexType>
          <xsd:sequence>
            <xsd:element name="sessionID" type="xsd:unsignedInt"/>
          </xsd:sequence>
        </xsd:complexType>
      </xsd:element>
      <xsd:element name="EndSessionResponse" type="IDSP:Result"/>
      <!-- The SOAP header that names the caller's session. -->
      <xsd:element name="sessionID" type="xsd:unsignedInt"/>
    </xsd:schema>
  </types>

  <message name="RunScriptRequest">
    <part name="parameters" element="IDSP:RunScript"/>
  </message>
  <message name="RunScriptResponse">
    <part name="parameters" element="IDSP:RunScriptResponse"/>
  </message>
  <message name="BeginSessionRequest">
    <part name="parameters" element="IDSP:BeginSession"/>
  </message>
  <message name="BeginSessionResponse">
    <part name="parameters" element="IDSP:BeginSessionResponse"/>
  </message>
  <message name="EndSessionRequest">
    <part name="parameters" element="IDSP:EndSession"/>
  </message>
  <message name="EndSessionResponse">
    <part name="parameters" element="IDSP:EndSessionResponse"/>
  </message>
  <message name="SessionHeader">
    <part name="sessionID" element="IDSP:sessionID"/>
  </message>

  <portType name="ServicePortType">
    <operation name="RunScript">
      <input message="IDSP:RunScriptRequest"/>
      <output message="IDSP:RunScriptResponse"/>
    </operation>
    <operation name="BeginSession">
      <input message="IDSP:BeginSessionRequest"/>
      <output message="IDSP:BeginSessionResponse"/>
    </operation>
    <operation name="EndSession">
      <input message="IDSP:EndSessionRequest"/>
      <output message="IDSP:EndSessionResponse"/>
    </operation>
  </portType>

  <binding name="ServiceBinding" type="IDSP:ServicePortType">
    <soap:binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>
    <operation name="RunScript">
      <soap:operation soapAction=""/>
      <input>
        <soap:header message="IDSP:SessionHeader" part="sessionID" use="literal"/>
        <soap:body use="literal" parts="parameters"/>
      </input>
      <output>
        <soap:body use="literal"/>
      </output>
    </operation>
    <operation name="BeginSession">
      <soap:operation soapAction=""/>
      <input>
        <soap:body use="literal"/>
      </input>
      <output>
        <soap:body use="literal"/>
      </output>
    </operation>
    <operation name="EndSession">
      <soap:operation soapAction=""/>
      <input>
        <soap:body use="literal"/>
      </input>
      <output>
        <soap:body use="literal"/>
      </output>
    </operation>
  </binding>

  <service name="Service">
    <port name="Service" binding="IDSP:ServiceBinding">
      <soap:address location="{LOCATION}"/>
    </port>
  </service>
</definitions>
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_wsdl_names_its_endpoint_and_is_xml() {
        let text = wsdl(&location_for_host("localhost:18383"));
        assert!(text.contains(r#"<soap:address location="http://localhost:18383/service"/>"#));
        let mut reader = quick_xml::Reader::from_str(&text);
        let mut elements = 0;
        loop {
            match reader.read_event().expect("well-formed") {
                quick_xml::events::Event::Eof => break,
                quick_xml::events::Event::Start(_) | quick_xml::events::Event::Empty(_) => {
                    elements += 1
                }
                _ => {}
            }
        }
        assert!(elements > 50, "{elements}");
        assert!(wsdl("http://a/?x=1&y=2").contains("x=1&amp;y=2"));
    }
}
